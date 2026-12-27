/**
 * Regras pessoais (ADR 0126): a pessoa autoriza, o módulo dono diz o que criar e como desfazer, e
 * aqui ficam a autorização da fonte, o limite do dia, o histórico, o desfazer e a pausa.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivil, type Instante, instante, paredeDe } from "@app/base/tempo";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import {
  anotarNoDiario,
  type Canal,
  type Contexto,
  type MeiosDaRegra,
  type ModeloDeRegra,
  type ModuloNoServidor,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { chaveDaFonte, type Fonte } from "../dominio.ts";
import { corresponde, fonteEstaAutorizada, fontesDisponiveis, permissoesDaIa } from "./fontes.ts";
import type { PoliticaDaIa } from "./politica.ts";

export const LIMITE_POR_DIA = 20;
export const DESFEITAS_PARA_PAUSAR = 3;
export const TIPO_DA_REGRA = "regraPessoal";
/** O tipo do aviso, que o banco e o contrato dos Avisos só aceitam em minúsculas. */
export const AVISO_DA_REGRA = "regrapessoal";

export interface OpcoesDasRegras {
  modulos?: readonly ModuloNoServidor[];
  /** O interruptor de operação. */
  desligado?: (modulo: string) => Promise<unknown>;
  ids?: GeradorDeIds;
  /** Quem acompanha o que a regra cria; sem isto, valem os módulos acima. */
  seguidores?: MeiosDaRegra["seguidores"];
  /** A central de avisos olha de novo a regra que suspendeu, pausou ou bateu no limite. */
  aoMudarRegra?: (contexto: Contexto, regra: Id) => Promise<void>;
}

export type SituacaoDaRegra = "ativa" | "desligada" | "suspensa" | "pausada";
export type AvisoDaRegra = "suspensa" | "pausada" | "limite" | "sem_busca";

export interface LinhaDaRegra {
  id: Id;
  version: number;
  model: string;
  scope: Record<string, unknown>;
  status: SituacaoDaRegra;
  notice: AvisoDaRegra | null;
  notice_at: Date | null;
  armed_at: Date;
  created_at: Date;
  changed_at: Date;
  changed_channel: Canal;
}

export interface LinhaDoItem {
  id: Id;
  version: number;
  rule_id: Id;
  run_id: Id;
  key: Id;
  record_id: Id | null;
  record_version: number | null;
  status: "criada" | "desfeita" | "mantida" | "limite";
  created_at: Date;
  changed_at: Date;
  changed_channel: Canal;
}

/** A montagem fecha o conjunto: regra não cria nada externo, financeiro nem do Cofre. */
export function registrarRegras(modulos: readonly ModuloNoServidor[]) {
  const modelos = new Map<string, ModeloDeRegra>();
  for (const modulo of modulos) {
    for (const modelo of modulo.regras ?? []) {
      if (modulo.id === "cofre" || modelo.modulos.includes("cofre"))
        throw new Error("O Cofre não tem regra pessoal.");
      if (modelo.risco !== "reversivel")
        throw new Error(`Regra só cria o que se desfaz: ${modelo.nome}.`);
      if (modelos.has(modelo.nome)) throw new Error(`Regra repetida: ${modelo.nome}.`);
      modelos.set(modelo.nome, modelo);
    }
  }
  return modelos;
}

export async function lerRegra({ banco, titular }: Contexto, id: Id) {
  const { rows } = await sql<LinhaDaRegra>`
    SELECT * FROM personal_rules WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
  return rows[0] ?? null;
}

async function ativas({ banco, titular }: Contexto) {
  const { rows } = await sql<LinhaDaRegra>`
    SELECT * FROM personal_rules WHERE owner_id = ${titular} AND status = 'ativa'
    ORDER BY created_at, id`.execute(banco);
  return rows;
}

export function criarRegras(politica: PoliticaDaIa, opcoes: OpcoesDasRegras = {}) {
  const modelos = registrarRegras(opcoes.modulos ?? []);
  const novoId = () => {
    if (!opcoes.ids) throw new Error("Falta o gerador de identificadores.");
    return opcoes.ids.novo();
  };
  const meios: MeiosDaRegra = {
    seguidores: () => opcoes.seguidores?.() ?? opcoes.modulos ?? [],
    novoId,
  };

  /** O modelo, se os módulos de que ele precisa estão ligados. */
  async function disponivel(contexto: Contexto, nome: string) {
    const modelo = modelos.get(nome);
    if (!modelo) return null;
    for (const modulo of [...modelo.modulos, "assistente"])
      if ((await desativadoPelaPessoa(contexto, modulo)) || (await opcoes.desligado?.(modulo)))
        return null;
    return modelo;
  }

  async function autorizada(contexto: Contexto, modelo: ModeloDeRegra) {
    const chave = chaveDaFonte({ modulo: modelo.fonte } as Fonte);
    const fonte = (await fontesDisponiveis(politica, contexto)).find(
      (item) => chaveDaFonte(item.fonte) === chave,
    );
    if (!fonte) return false;
    const permissao = (await permissoesDaIa(contexto)).find((linha) => corresponde(linha, fonte));
    return fonteEstaAutorizada(permissao, fonte, politica.configuracao?.politica);
  }

  /** Mudança que o serviço faz por conta própria: entra no diário e avisa a central. */
  async function mudar(
    contexto: Contexto,
    id: Id,
    mudanca: { status?: SituacaoDaRegra; aviso: AvisoDaRegra },
  ) {
    const { rows } = await sql<{ version: number }>`
      UPDATE personal_rules SET status = COALESCE(${mudanca.status ?? null}, status),
        notice = ${mudanca.aviso}, notice_at = ${contexto.agora}, version = version + 1,
        changed_at = ${contexto.agora}, changed_channel = 'trabalho'
      WHERE owner_id = ${contexto.titular} AND id = ${id} RETURNING version`.execute(
      contexto.banco,
    );
    const versao = rows[0]?.version;
    if (versao === undefined) return;
    await anotarNoDiario(contexto, [{ tipo: TIPO_DA_REGRA, id, versao }]);
    await opcoes.aoMudarRegra?.(contexto, id);
  }

  async function suspenderPorFonte(contexto: Contexto, fonte: string) {
    for (const regra of await ativas(contexto))
      if (modelos.get(regra.model)?.fonte === fonte)
        await mudar(contexto, regra.id, { status: "suspensa", aviso: "suspensa" });
  }

  async function haRegraAtiva({ banco, titular }: Contexto) {
    const { rows } = await sql`
      SELECT 1 FROM personal_rules WHERE owner_id = ${titular} AND status = 'ativa'
      LIMIT 1`.execute(banco);
    return rows.length > 0;
  }

  /** As regras ligadas em cujo escopo o registro que chegou cabe. */
  async function interessadas(contexto: Contexto, origem: Id) {
    const lista: { regra: LinhaDaRegra; modelo: ModeloDeRegra }[] = [];
    for (const regra of await ativas(contexto)) {
      const modelo = await disponivel(contexto, regra.model);
      if (!modelo) continue;
      const escopo = modelo.escopo.safeParse(regra.scope);
      if (escopo.success && (await modelo.interessa(contexto, escopo.data, origem)))
        lista.push({ regra, modelo });
    }
    return lista;
  }

  async function novaExecucao(contexto: Contexto, regra: Id, origem: Id, motivo: string | null) {
    const id = novoId();
    await sql`INSERT INTO personal_rule_runs (owner_id, id, rule_id, source_id, reason, created_at,
        changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${regra}, ${origem}, ${motivo}, ${contexto.agora},
        ${contexto.agora}, 'trabalho')`.execute(contexto.banco);
    return id;
  }

  /** O nome de cada item, lido na fonte pelo modelo da regra: o histórico não o guarda. */
  async function nomear(contexto: Contexto, itens: readonly { model: string; key: Id }[]) {
    const nomes = new Map<Id, string>();
    for (const [nome, modelo] of modelos) {
      const chaves = itens.filter(({ model }) => model === nome).map(({ key }) => key);
      for (let inicio = 0; inicio < chaves.length; inicio += 500)
        for (const [chave, titulo] of await modelo.titulos(
          contexto,
          chaves.slice(inicio, inicio + 500),
        ))
          nomes.set(chave, titulo);
    }
    return (chave: Id) => nomes.get(chave) ?? "Tarefa que não está mais disponível";
  }

  /** As interessadas que têm o que ler neste registro, com os trechos de cada uma. */
  async function comTrechos(contexto: Contexto, origem: Id) {
    const lista: { regra: LinhaDaRegra; modelo: ModeloDeRegra; trechos: readonly string[] }[] = [];
    for (const { regra, modelo } of await interessadas(contexto, origem)) {
      const escopo = modelo.escopo.parse(regra.scope);
      const trechos = await modelo.trechosDoEscopo(contexto, escopo, origem);
      if (trechos.length) lista.push({ regra, modelo, trechos });
    }
    return lista;
  }

  /** A análise pedida por regra não saiu: cada uma que a esperava anota e avisa. */
  async function falhou(contexto: Contexto, origem: Id) {
    await travarContadorDeMudancas(contexto);
    for (const { regra } of await comTrechos(contexto, origem)) {
      await novaExecucao(contexto, regra.id, origem, "analise_falhou");
      await mudar(contexto, regra.id, { aviso: "sem_busca" });
    }
  }

  /**
   * O registro chegou: pede a análise às regras que o querem, ou anota por que ela não saiu.
   * `previsao` é a da IA, feita fora desta transação.
   */
  async function analisar(
    contexto: Contexto,
    origem: Id,
    previsao: { codigo: string; centavos?: number },
  ) {
    await travarContadorDeMudancas(contexto);
    for (const { regra, modelo } of await interessadas(contexto, origem))
      if (!(await autorizada(contexto, modelo)))
        await mudar(contexto, regra.id, { status: "suspensa", aviso: "suspensa" });
    // Uma análise por registro, com os trechos de todas as regras que o querem.
    const pedidos = new Map<ModeloDeRegra, Set<string>>();
    for (const { regra, modelo, trechos } of await comTrechos(contexto, origem)) {
      if (previsao.codigo !== "disponivel" || previsao.centavos === undefined) {
        await novaExecucao(contexto, regra.id, origem, previsao.codigo);
        await mudar(contexto, regra.id, { aviso: "sem_busca" });
        continue;
      }
      const juntos = pedidos.get(modelo) ?? new Set<string>();
      for (const trecho of trechos) juntos.add(trecho);
      pedidos.set(modelo, juntos);
    }
    if (previsao.centavos === undefined) return;
    for (const [modelo, trechos] of pedidos)
      await modelo.analisar(contexto, origem, previsao.centavos, novoId, [...trechos]);
  }

  async function criadosHoje(contexto: Contexto, regra: Id) {
    const { rows } = await sql<{ total: number }>`
      SELECT count(*)::integer AS total FROM personal_rule_items
      WHERE owner_id = ${contexto.titular} AND rule_id = ${regra} AND status <> 'limite'
        AND (created_at AT TIME ZONE ${contexto.fuso})::date
          = (${contexto.agora}::timestamptz AT TIME ZONE ${contexto.fuso})::date`.execute(
      contexto.banco,
    );
    return rows[0]?.total ?? 0;
  }

  /** Guarda o item; o que ficou acima do limite num dia pode ser criado em outro. */
  async function anotarItem(
    contexto: Contexto,
    item: { regra: Id; execucao: Id; chave: Id; registro: Id | null; versao: number | null },
  ) {
    await sql`INSERT INTO personal_rule_items (owner_id, id, rule_id, run_id, key, record_id,
        record_version, status, created_at, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${novoId()}, ${item.regra}, ${item.execucao}, ${item.chave},
        ${item.registro}, ${item.versao}, ${item.registro ? "criada" : "limite"},
        ${contexto.agora}, ${contexto.agora}, 'trabalho')
      ON CONFLICT (owner_id, rule_id, key) DO UPDATE SET run_id = EXCLUDED.run_id,
        record_id = EXCLUDED.record_id, record_version = EXCLUDED.record_version,
        status = EXCLUDED.status,
        created_at = EXCLUDED.created_at, changed_at = EXCLUDED.changed_at,
        version = personal_rule_items.version + 1
      WHERE personal_rule_items.status = 'limite'`.execute(contexto.banco);
  }

  /** Faz o que as regras ligadas mandam com o que a análise de um registro achou. */
  async function aplicar(contexto: Contexto, origem: Id) {
    await travarContadorDeMudancas(contexto);
    // A situação é lida aqui, na hora de agir: desligar vale para o que já estava na fila.
    for (const regra of await ativas(contexto)) {
      const modelo = await disponivel(contexto, regra.model);
      if (!modelo) continue;
      if (!(await autorizada(contexto, modelo))) {
        await mudar(contexto, regra.id, { status: "suspensa", aviso: "suspensa" });
        continue;
      }
      const escopo = modelo.escopo.safeParse(regra.scope);
      if (!escopo.success) continue;
      const achados = await modelo.candidatos(contexto, escopo.data, { origem });
      const abertos = achados.filter((item) => !item.feito);
      if (!abertos.length) continue;
      const { rows } = await sql<{ key: string }>`
        SELECT key FROM personal_rule_items WHERE owner_id = ${contexto.titular}
          AND rule_id = ${regra.id} AND status <> 'limite'`.execute(contexto.banco);
      const feitos = new Set(rows.map(({ key }) => key));
      const novos = abertos.filter((item) => !feitos.has(item.chave));
      if (!novos.length) continue;

      const execucao = await novaExecucao(contexto, regra.id, origem, null);
      let hoje = await criadosHoje(contexto, regra.id);
      let anotados = 0;
      let passou = false;
      for (const item of novos) {
        const base = { regra: regra.id, execucao, chave: item.chave };
        if (hoje >= LIMITE_POR_DIA) {
          await anotarItem(contexto, { ...base, registro: null, versao: null });
          passou = true;
          anotados++;
          continue;
        }
        const feito = await modelo.executar(contexto, item.chave, meios);
        if ("recusa" in feito) continue;
        await anotarItem(contexto, { ...base, registro: feito.registro, versao: feito.versao });
        hoje++;
        anotados++;
      }
      if (!anotados)
        await sql`DELETE FROM personal_rule_runs
          WHERE owner_id = ${contexto.titular} AND id = ${execucao}`.execute(contexto.banco);
      if (passou) await mudar(contexto, regra.id, { aviso: "limite" });
    }
  }

  async function desfazerItem(
    contexto: Contexto,
    regra: LinhaDaRegra,
    item: Pick<LinhaDoItem, "id" | "key" | "record_version">,
    canal: Canal,
  ) {
    const modelo = modelos.get(regra.model);
    if (!modelo) throw new Error("Modelo de regra indisponível.");
    const feito = await modelo.desfazer(contexto, item.key, meios, item.record_version);
    await sql`UPDATE personal_rule_items SET status = ${"feito" in feito ? "desfeita" : "mantida"},
        version = version + 1, changed_at = ${contexto.agora}, changed_channel = ${canal}
      WHERE owner_id = ${contexto.titular} AND id = ${item.id}`.execute(contexto.banco);
  }

  /** Três execuções desfeitas na semana, desde que a regra foi ligada, pausam. */
  async function conferirPausa(contexto: Contexto, id: Id) {
    const regra = await lerRegra(contexto, id);
    if (regra?.status !== "ativa") return;
    const { rows } = await sql<{ total: number }>`
      SELECT count(*)::integer AS total FROM personal_rule_runs
      WHERE owner_id = ${contexto.titular} AND rule_id = ${id}
        AND undone_at >= GREATEST(${contexto.agora}::timestamptz - interval '7 days',
          ${regra.armed_at.toISOString()}::timestamptz)`.execute(contexto.banco);
    if ((rows[0]?.total ?? 0) >= DESFEITAS_PARA_PAUSAR)
      await mudar(contexto, id, { status: "pausada", aviso: "pausada" });
  }

  return {
    modelos,
    disponivel,
    autorizada,
    haRegraAtiva,
    interessadas,
    comTrechos,
    nomear,
    analisar,
    falhou,
    aplicar,
    suspenderPorFonte,
    desfazerItem,
    conferirPausa,
  };
}

export type Regras = ReturnType<typeof criarRegras>;

const TITULOS_DOS_AVISOS: Record<AvisoDaRegra, string> = {
  suspensa: "Regra suspensa: ela perdeu a permissão de ler a fonte",
  pausada: "Regra pausada: você desfez execuções demais nesta semana",
  limite: `Regra no limite de ${LIMITE_POR_DIA} itens por dia`,
  sem_busca: "Regra sem análise: uma reunião nova não foi lida",
};

const quandoAvisa = (contexto: Contexto, desde: Date) => {
  // O minuto seguinte: aviso com hora anterior à própria mudança não nasce.
  const quando: Instante = instante(new Date(desde.getTime() + 60_000).toISOString());
  const parede = paredeDe(quando, contexto.fuso);
  return { prazo: diaCivil(parede.slice(0, 10)), hora: parede.slice(11, 16) };
};

/** A regra que parou ou deixou de criar aparece na central. */
export const regrasParaAvisos = {
  async ler(contexto: Contexto, id: Id) {
    const linha = await lerRegra(contexto, id);
    if (!linha) return null;
    if (!linha.notice || !linha.notice_at)
      return {
        prazo: null,
        hora: null,
        ativo: false,
        mudadoEm: instante(linha.changed_at.toISOString()),
        desde: instante(linha.created_at.toISOString()),
      };
    const parou = linha.notice === "suspensa" || linha.notice === "pausada";
    return {
      ...quandoAvisa(contexto, linha.notice_at),
      // Parada, avisa enquanto estiver parada; limite e falta de análise, enquanto ligada.
      ativo: parou ? linha.status === linha.notice : linha.status === "ativa",
      mudadoEm: instante(linha.notice_at.toISOString()),
      desde: instante(linha.notice_at.toISOString()),
    };
  },
  async titulos({ banco, titular }: Contexto, ids: readonly Id[]) {
    if (!ids.length) return new Map<Id, string>();
    const { rows } = await sql<{ id: string; notice: AvisoDaRegra | null }>`
      SELECT id, notice FROM personal_rules
      WHERE owner_id = ${titular} AND id = ANY(${[...ids]}::uuid[])`.execute(banco);
    return new Map(
      rows.flatMap(({ id, notice }) =>
        notice ? [[identificador(id), TITULOS_DOS_AVISOS[notice]] as const] : [],
      ),
    );
  },
};
