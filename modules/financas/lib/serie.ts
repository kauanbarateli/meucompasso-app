/**
 * A regra que se repete e as ocorrências dela (MC18-03). Uma ocorrência é uma conta como as
 * outras. A fila confere a regra contra as ocorrências e pede o que falta pelo caminho de todos
 * os comandos: gerar, acertar ao que a regra diz hoje, e marcar a próxima geração.
 */
import { createHash } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, instanteDaParede, somarDias } from "@app/base/tempo";
import {
  agendar,
  type Campos,
  type Canal,
  type Contexto,
  type Entidade,
  type Impedimento,
  type Trabalho,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { repeticaoNova } from "../contrato.ts";
import { momento } from "./leitura.ts";
import {
  datasDaRegra,
  type Frequencia,
  horizonte,
  periodoDe,
  proximaGeracao,
  type Regra,
} from "./repeticao.ts";
import { tabelas } from "./tabelas.ts";

/** O tipo do registro da regra. A fila de finanças acompanha as mudanças dele. */
export const TIPO_DA_SERIE = "repeticao";
/** Quantas ocorrências por passagem: a transação da fila é curta. */
const POR_PASSAGEM = 24;

export interface Serie {
  id: Id;
  version: number;
  nome: string;
  valor: number;
  sentido: "pagar" | "receber";
  frequencia: Frequencia;
  inicio: DiaCivil;
  diaDoMes: number;
  ate: DiaCivil | null;
  horaDoAviso: string | null;
  pausada: boolean;
  pularAte: DiaCivil | null;
  sucessora: Id | null;
  ateDaAnterior: DiaCivil | null;
  geraEm: DiaCivil | null;
  alteradaEm: Date | string;
  canal: Canal;
}

export async function seriesDoTitular(
  contexto: Contexto,
  filtro: { ids?: readonly Id[]; sucessora?: Id } = {},
): Promise<Serie[]> {
  if (filtro.ids && !filtro.ids.length) return [];
  let consulta = tabelas(contexto)
    .selectFrom("bill_series")
    .selectAll()
    .select([
      sql<string>`starts_on::text`.as("inicio"),
      sql<string | null>`until_on::text`.as("ate"),
      sql<string | null>`skip_before::text`.as("pular_ate"),
      sql<string | null>`previous_until::text`.as("ate_da_anterior"),
      sql<string | null>`next_run_on::text`.as("gera_em"),
    ])
    .where("owner_id", "=", contexto.titular);
  if (filtro.ids) consulta = consulta.where("id", "in", [...filtro.ids]);
  if (filtro.sucessora) consulta = consulta.where("successor_id", "=", filtro.sucessora);
  const linhas = await consulta.execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    nome: linha.name,
    valor: linha.amount_cents,
    sentido: linha.direction,
    frequencia: linha.frequency,
    inicio: linha.inicio as DiaCivil,
    diaDoMes: linha.month_day,
    ate: linha.ate as DiaCivil | null,
    horaDoAviso: linha.alert_time,
    pausada: linha.paused,
    pularAte: linha.pular_ate as DiaCivil | null,
    sucessora: linha.successor_id as Id | null,
    ateDaAnterior: linha.ate_da_anterior as DiaCivil | null,
    geraEm: linha.gera_em as DiaCivil | null,
    alteradaEm: linha.changed_at,
    canal: linha.changed_channel,
  }));
}

export const regraDe = ({ frequencia, inicio, diaDoMes, ate }: Serie): Regra => ({
  frequencia,
  inicio,
  diaDoMes,
  ate,
});

/** As datas que a regra quer até o horizonte, cada uma no seu período. */
function periodosDaRegra(serie: Serie, hoje: DiaCivil): Map<string, DiaCivil> {
  return new Map(
    datasDaRegra(regraDe(serie), horizonte(hoje)).map((data) => [
      periodoDe(serie.frequencia, data),
      data,
    ]),
  );
}

const diaDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);
const marcaDe = ({ id, version }: Serie) => `${id}:${version}`;
/** Fora da regra: depois do fim, ou à frente de uma pausa. */
const fora = (serie: Serie, data: DiaCivil, hoje: DiaCivil) =>
  (serie.ate !== null && data > serie.ate) || (serie.pausada && data > hoje);

/** O identificador se calcula da regra e do período: gerar duas vezes não duplica. */
export function idDaOcorrencia(serie: Id, periodo: string): Id {
  const bytes = createHash("sha256").update(`ocorrencia:${serie}:${periodo}`).digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex").slice(0, 32);
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}

/** O que a fila e a tela leem de uma ocorrência. */
export async function ocorrenciasDaSerie(contexto: Contexto, serie: Id) {
  const linhas = await tabelas(contexto)
    .selectFrom("bills")
    .leftJoin("bill_payments", (juncao) =>
      juncao
        .onRef("bill_payments.owner_id", "=", "bills.owner_id")
        .onRef("bill_payments.bill_id", "=", "bills.id")
        .on("bill_payments.undone_at", "is", null),
    )
    .select([
      "bills.id",
      "bills.version",
      "bills.series_period",
      "bills.series_mark",
      "bills.adjusted",
      "bills.removed_by_series",
      "bills.deleted_at",
      "bill_payments.id as pagamento",
      sql<string>`bills.due_on::text`.as("due_on"),
    ])
    .where("bills.owner_id", "=", contexto.titular)
    .where("bills.series_id", "=", serie)
    .execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    periodo: linha.series_period ?? "",
    marca: linha.series_mark,
    ajustada: linha.adjusted,
    tiradaPelaRegra: linha.removed_by_series,
    excluida: linha.deleted_at !== null,
    paga: linha.pagamento !== null,
    vencimento: linha.due_on as DiaCivil,
  }));
}

interface NovaSerie {
  name: string;
  amount_cents: number;
  alert_time: string | null;
}

/** As colunas de criação, comuns à regra nova e à que nasce de uma divisão. */
function colunas(
  contexto: Contexto,
  id: Id,
  { versao, agora, canal }: { versao: number; agora: string; canal: Canal },
) {
  return {
    owner_id: contexto.titular,
    id,
    version: versao,
    created_at: agora,
    changed_at: agora,
    changed_channel: canal,
  };
}

async function lerSerie(contexto: Contexto, id: Id) {
  const [serie] = await seriesDoTitular(contexto, { ids: [id] });
  if (!serie) return null;
  return {
    versao: serie.version,
    campos: {
      name: serie.nome,
      amount_cents: serie.valor,
      until_on: serie.ate,
      paused: serie.pausada,
      successor_id: serie.sucessora,
    },
    alteradoEm: momento(serie.alteradaEm),
    canal: serie.canal,
  };
}

/** A regra: criar, pausar, retomar, encerrar e desfazer a divisão. */
export const serie: Entidade = {
  tipo: TIPO_DA_SERIE,
  ler: lerSerie,
  async inserir(contexto, id, alteracao) {
    // Os campos chegam sem tipo: o mesmo formato do comando os lê de novo, um a um.
    const campos = repeticaoNova.parse(alteracao.campos);
    await tabelas(contexto)
      .insertInto("bill_series")
      .values({
        ...colunas(contexto, id, alteracao),
        name: campos.name,
        amount_cents: campos.amount_cents,
        direction: campos.direction ?? "pagar",
        frequency: campos.frequency,
        starts_on: campos.starts_on,
        month_day: Number(campos.starts_on.slice(8)),
        until_on: campos.until_on,
        alert_time: campos.alert_time,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const { paused, until_on, successor_id } = campos as {
      paused?: boolean;
      until_on?: DiaCivil | null;
      successor_id?: null;
    };
    const [antes] = await seriesDoTitular(contexto, { ids: [id] });
    if (!antes) return;
    const banco = tabelas(contexto);
    let restaurar = {};
    if (successor_id === null && antes.sucessora) {
      // Desfazer a divisão: as ocorrências voltam, e a regra nova deixa de existir.
      const [nova] = await seriesDoTitular(contexto, { ids: [antes.sucessora] });
      await banco
        .updateTable("bills")
        .set({ series_id: id })
        .where("owner_id", "=", contexto.titular)
        .where("series_id", "=", antes.sucessora)
        .execute();
      await banco
        .deleteFrom("bill_series")
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", antes.sucessora)
        .execute();
      restaurar = { successor_id: nova?.sucessora ?? null, until_on: nova?.ateDaAnterior ?? null };
    }
    await banco
      .updateTable("bill_series")
      .set({
        ...restaurar,
        ...(until_on !== undefined && { until_on }),
        ...(paused !== undefined && {
          paused,
          // Retomar não traz de volta o que passou durante a pausa.
          ...(!paused && antes.pausada && { skip_before: diaDe(contexto) }),
        }),
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover() {
    throw new Error("Repetição não se exclui: encerra-se.");
  },
};

interface Divisao extends NovaSerie {
  previous_id: Id;
  /** O vencimento da ocorrência a partir da qual vale. */
  from_on: DiaCivil;
  due_on: DiaCivil;
}

/** "Esta e as próximas": a regra antiga para antes, e uma nova começa nesta ocorrência. */
export const serieDividida: Entidade = {
  ...serie,
  async inserir(contexto, id, alteracao) {
    const campos = alteracao.campos as unknown as Divisao;
    const [antes] = await seriesDoTitular(contexto, { ids: [campos.previous_id] });
    if (!antes) return;
    const banco = tabelas(contexto);
    await banco
      .insertInto("bill_series")
      .values({
        ...colunas(contexto, id, alteracao),
        name: campos.name,
        amount_cents: campos.amount_cents,
        direction: antes.sentido,
        frequency: antes.frequencia,
        starts_on: campos.due_on,
        // Sem mudar o dia, o original continua: 30 de abril segue sendo "dia 31".
        month_day:
          campos.due_on === campos.from_on ? antes.diaDoMes : Number(campos.due_on.slice(8)),
        until_on: antes.ate,
        alert_time: campos.alert_time,
        paused: antes.pausada,
        skip_before: antes.pularAte,
        successor_id: antes.sucessora,
        previous_until: antes.ate,
      })
      .execute();
    await banco
      .updateTable("bills")
      .set({ series_id: id })
      .where("owner_id", "=", contexto.titular)
      .where("series_id", "=", antes.id)
      .where("series_period", ">=", periodoDe(antes.frequencia, campos.from_on))
      .execute();
    await banco
      .updateTable("bill_series")
      .set({
        until_on: somarDias(campos.from_on, -1),
        successor_id: id,
        version: antes.version + 1,
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", antes.id)
      .execute();
  },
};

export async function impedimentoDaDivisao(
  contexto: Contexto,
  _id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const { previous_id, from_on, due_on } = campos as unknown as Divisao;
  const [antes] = await seriesDoTitular(contexto, { ids: [previous_id] });
  const periodo = antes && periodoDe(antes.frequencia, from_on);
  const existe =
    antes &&
    (await ocorrenciasDaSerie(contexto, antes.id)).some(
      (ocorrencia) => ocorrencia.periodo === periodo && !ocorrencia.excluida,
    );
  if (!antes || !existe) {
    return { code: "repeticao_mudou", message: "Esta repetição mudou. Feche e confira." };
  }
  if (periodoDe(antes.frequencia, due_on) !== periodo) {
    return {
      code: "dia_fora_do_periodo",
      message: "Para esta e as próximas, o novo dia precisa ficar no mesmo período.",
    };
  }
  return null;
}

/**
 * A ocorrência como a regra a escreve. Os valores saem sempre da regra, nunca do pedido: quem
 * repete o comando da fila só consegue o que ela própria faria.
 */
export const ocorrencia: Entidade = {
  tipo: "contaapagar",
  async ler(contexto, id) {
    const linha = await tabelas(contexto)
      .selectFrom("bills")
      .select(["version", "series_mark", "series_id", "changed_at", "changed_channel"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("series_id", "is not", null)
      // A excluída pela pessoa não volta pela regra.
      .where((e) => e.or([e("deleted_at", "is", null), e("removed_by_series", "=", true)]))
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { rule_mark: linha.series_mark },
      alteradoEm: momento(linha.changed_at),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { series_id, period } = campos as { series_id: Id; period: string };
    const [regra] = await seriesDoTitular(contexto, { ids: [series_id] });
    const data = regra && periodosDaRegra(regra, diaDe(contexto)).get(period);
    if (!regra || !data) return;
    await tabelas(contexto)
      .insertInto("bills")
      .values({
        ...colunas(contexto, id, { versao, agora, canal }),
        name: regra.nome,
        amount_cents: regra.valor,
        due_on: data,
        alert_time: regra.horaDoAviso,
        direction: regra.sentido,
        series_id,
        series_period: period,
        series_mark: marcaDe(regra),
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    const banco = tabelas(contexto);
    const linha = await banco
      .selectFrom("bills")
      .select([
        "series_id",
        "series_period",
        "adjusted",
        "removed_by_series",
        sql<string>`due_on::text`.as("due_on"),
      ])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    const [regra] = await seriesDoTitular(contexto, { ids: [linha.series_id as Id] });
    if (!regra) return;
    const hoje = diaDe(contexto);
    const data = periodosDaRegra(regra, hoje).get(linha.series_period ?? "");
    const paga = await banco
      .selectFrom("bill_payments")
      .select("id")
      .where("owner_id", "=", contexto.titular)
      .where("bill_id", "=", id)
      .where("undone_at", "is", null)
      .executeTakeFirst();
    // Paga ou ajustada à mão não muda.
    const mexe = !paga && !linha.adjusted;
    const vence = data ?? (linha.due_on as DiaCivil);
    // O que saiu numa pausa e venceu durante ela não volta.
    const sai =
      mexe && (fora(regra, vence, hoje) || (linha.removed_by_series && pulada(regra, vence)));
    await banco
      .updateTable("bills")
      .set({
        ...(mexe &&
          !sai &&
          data && {
            name: regra.nome,
            amount_cents: regra.valor,
            due_on: data,
            alert_time: regra.horaDoAviso,
          }),
        ...(mexe && { deleted_at: sai ? agora : null, removed_by_series: sai }),
        series_mark: marcaDe(regra),
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover() {
    throw new Error("A ocorrência se exclui como conta.");
  },
};

export async function impedimentoDaGeracao(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const { series_id, period } = campos as { series_id: Id; period: string };
  const [regra] = await seriesDoTitular(contexto, { ids: [series_id] });
  const hoje = diaDe(contexto);
  const data = regra && periodosDaRegra(regra, hoje).get(period);
  const cabe = regra && data && !fora(regra, data, hoje) && !pulada(regra, data);
  if (!cabe || id !== idDaOcorrencia(series_id, period)) {
    return { code: "ocorrencia_fora_da_regra", message: "Esta ocorrência não está na repetição." };
  }
  return null;
}

const pulada = (serie: Serie, data: DiaCivil) => serie.pularAte !== null && data < serie.pularAte;

/** Confere cada regra contra as ocorrências dela, e a que a sucede junto. */
export function trabalhoDaRepeticao(ids: GeradorDeIds): Trabalho {
  return {
    async gravar(contexto, { id }, { comandar }) {
      await travarContadorDeMudancas(contexto);
      const hoje = diaDe(contexto);
      let restam = POR_PASSAGEM;
      const vistas = new Set<Id>();
      let proxima: Id | null = id;
      while (proxima && !vistas.has(proxima)) {
        vistas.add(proxima);
        const [regra]: Serie[] = await seriesDoTitular(contexto, { ids: [proxima] });
        if (!regra) break;
        proxima = regra.sucessora;
        const existentes = await ocorrenciasDaSerie(contexto, regra.id);
        for (const atual of existentes) {
          if (atual.marca === marcaDe(regra) || atual.paga || atual.ajustada) continue;
          if (atual.excluida && !atual.tiradaPelaRegra) continue;
          if (restam-- <= 0) break;
          await comandar("acertarOcorrencia", {
            entityId: atual.id,
            observedVersion: atual.version,
            changes: { rule_mark: { seen: atual.marca, next: marcaDe(regra) } },
          });
        }
        const ocupados = new Set(existentes.map(({ periodo }) => periodo));
        for (const [periodo, data] of periodosDaRegra(regra, hoje)) {
          if (ocupados.has(periodo) || fora(regra, data, hoje) || pulada(regra, data)) continue;
          if (restam-- <= 0) break;
          await comandar("gerarOcorrencia", {
            entityId: idDaOcorrencia(regra.id, periodo),
            changes: { series_id: { next: regra.id }, period: { next: periodo } },
          });
        }
        await marcarProxima(contexto, ids, regra, hoje);
      }
      // O que não coube fica para a passagem seguinte, na mesma visita.
      if (restam < 0) {
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "financas",
          tipo: TIPO_DA_SERIE,
          entidade: id,
        });
      }
    },
  };
}

/** Uma marcação por dia: a fila não se multiplica a cada mudança. */
async function marcarProxima(contexto: Contexto, ids: GeradorDeIds, serie: Serie, hoje: DiaCivil) {
  const dia = serie.pausada ? null : proximaGeracao(regraDe(serie), hoje);
  if (!dia || dia === serie.geraEm) return;
  const para = instanteDaParede(dia, contexto.fuso);
  if (!para) return;
  await agendar(contexto, {
    id: ids.novo(),
    modulo: "financas",
    tipo: TIPO_DA_SERIE,
    entidade: serie.id,
    para,
  });
  await tabelas(contexto)
    .updateTable("bill_series")
    .set({ next_run_on: dia })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", serie.id)
    .execute();
}

/** Área reativada: cada regra em uso é olhada agora, e a fila marca a próxima geração. */
export async function retomarRepeticoes(contexto: Contexto, ids: GeradorDeIds) {
  const { rows } = await sql<{ id: Id }>`
    UPDATE bill_series SET next_run_on = NULL
     WHERE owner_id = ${contexto.titular} AND NOT paused
    RETURNING id
  `.execute(contexto.banco);
  for (const { id } of rows) {
    await agendar(contexto, {
      id: ids.novo(),
      modulo: "financas",
      tipo: TIPO_DA_SERIE,
      entidade: id,
    });
  }
}
