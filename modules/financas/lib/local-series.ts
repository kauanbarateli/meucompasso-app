/**
 * A repetição no app sem conta, com as regras de `serie.ts`. Não há fila: a regra é conferida
 * contra as ocorrências na própria gravação de quem a muda, e de novo ao abrir o app, que gera até
 * doze meses à frente. O identificador de cada ocorrência sai da regra e do período, e o período
 * ocupado não ganha outra: reabrir não duplica.
 */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, somarDias } from "@app/base/tempo";
import type {
  AlteracaoDaArea,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  Impedimento,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import { z } from "zod";
import { repeticaoDividida, repeticaoMudada, repeticaoNova } from "../contrato.ts";
import { idDaOcorrencia } from "./id-da-ocorrencia.ts";
import {
  type CamposDaContaAPagar,
  type CamposDaSerie,
  type CamposDoPagamento,
  gravado,
  gravar,
  hojeDe,
  type Linha,
  marcas,
  momentoDe,
  mudar,
  nascimento,
  TIPOS,
  todos,
} from "./local-base.ts";
import { sigilosos } from "./local-razao.ts";
import { datasDaRegra, horizonte, periodoDe } from "./repeticao.ts";

/** Quantas gravações da repetição cabem num só pedido à cópia; o que passar segue no próximo. */
export const LOTE_DA_REPETICAO = 500;

type Serie = Linha<CamposDaSerie>;

/** As datas que a regra quer até o horizonte, cada uma no seu período. */
function periodosDaRegra(serie: Serie, hoje: DiaCivil): Map<string, DiaCivil> {
  const regra = {
    frequencia: serie.frequency,
    inicio: serie.starts_on,
    diaDoMes: serie.month_day,
    ate: serie.until_on,
  };
  return new Map(
    datasDaRegra(regra, horizonte(hoje)).map((data) => [periodoDe(serie.frequency, data), data]),
  );
}

const marcaDe = ({ id, version }: Serie) => `${id}:${version}`;
/** Fora da regra: depois do fim, ou à frente de uma pausa. */
const fora = (serie: Serie, data: DiaCivil, hoje: DiaCivil) =>
  (serie.until_on !== null && data > serie.until_on) || (serie.paused && data > hoje);
const pulada = (serie: Serie, data: DiaCivil) =>
  serie.skip_before !== null && data < serie.skip_before;

const serieGravada = (leitura: LeituraDaArea, id: string) =>
  gravado<CamposDaSerie>(leitura, TIPOS.serie, id);

/** Uma gravação que a conferência da regra ainda deve. */
interface Gravacao {
  id: string;
  version: number;
  campos: CamposDaContaAPagar;
}

/**
 * O que falta para as ocorrências dizerem o que a regra diz, a partir de uma regra e das que a
 * sucedem. Paga, ajustada à mão ou excluída pela pessoa não muda; o período que já teve ocorrência
 * não ganha outra.
 */
function conferirRegras(
  leitura: LeituraDaArea,
  inicios: readonly string[],
  momento: Pick<AlteracaoDaArea, "agora" | "fuso" | "canal">,
): Gravacao[] {
  const hoje = hojeDe(momento);
  const pagas = new Set(
    todos<CamposDoPagamento>(leitura, TIPOS.pagamento)
      .filter((pagamento) => pagamento.undone_at === null)
      .map((pagamento) => pagamento.bill_id),
  );
  const contas = todos<CamposDaContaAPagar>(leitura, TIPOS.conta);
  const gravacoes: Gravacao[] = [];
  const vistas = new Set<string>();
  for (const inicio of inicios) {
    let proxima: string | null = inicio;
    while (proxima && !vistas.has(proxima)) {
      vistas.add(proxima);
      const regra: Serie | undefined = serieGravada(leitura, proxima);
      if (!regra) break;
      proxima = regra.successor_id;
      const periodos = periodosDaRegra(regra, hoje);
      const marca = marcaDe(regra);
      const existentes = contas.filter((conta) => conta.series_id === regra.id);
      for (const { id, version, ...atual } of existentes) {
        if (atual.series_mark === marca || pagas.has(id) || atual.adjusted) continue;
        if (atual.deleted_at !== null && !atual.removed_by_series) continue;
        const data = periodos.get(atual.series_period ?? "");
        const vence = data ?? atual.due_on;
        // O que saiu numa pausa e venceu durante ela não volta.
        const sai = fora(regra, vence, hoje) || (atual.removed_by_series && pulada(regra, vence));
        gravacoes.push({
          id,
          version: version + 1,
          campos: {
            ...atual,
            ...(!sai &&
              data && {
                name: regra.name,
                amount_cents: regra.amount_cents,
                due_on: data,
                alert_time: regra.alert_time,
              }),
            deleted_at: sai ? momento.agora : null,
            removed_by_series: sai,
            series_mark: marca,
            ...marcas(momento),
          },
        });
      }
      const ocupados = new Set(existentes.map((conta) => conta.series_period));
      for (const [periodo, data] of periodos) {
        if (ocupados.has(periodo) || fora(regra, data, hoje) || pulada(regra, data)) continue;
        const id = idDaOcorrencia(regra.id, periodo);
        if (leitura.registro(TIPOS.conta, id)) continue;
        gravacoes.push({
          id,
          version: 1,
          campos: {
            name: regra.name,
            amount_cents: regra.amount_cents,
            due_on: data,
            alert_time: regra.alert_time,
            direction: regra.direction,
            adjusted: false,
            series_id: regra.id,
            series_period: periodo,
            series_mark: marca,
            removed_by_series: false,
            deleted_at: null,
            ...nascimento(momento),
          },
        });
      }
    }
  }
  return gravacoes;
}

/** Grava o que cabe; diz se sobrou. */
function aplicar(escrita: EscritaDaArea, gravacoes: readonly Gravacao[], lote: number) {
  for (const { id, version, campos } of gravacoes.slice(0, lote))
    gravar(escrita, TIPOS.conta, id, version, campos);
  return gravacoes.length > lote;
}

/** As regras em uso: pausada não gera. */
const emUso = (leitura: LeituraDaArea) =>
  todos<CamposDaSerie>(leitura, TIPOS.serie)
    .filter((serie) => !serie.paused)
    .map((serie) => serie.id);

export const serie: EntidadeLocal = {
  tipo: TIPOS.serie,
  ler(leitura, id) {
    const lida = serieGravada(leitura, id);
    if (!lida) return null;
    const { name, amount_cents, until_on, paused, successor_id } = lida;
    return {
      versao: lida.version,
      campos: { name, amount_cents, until_on, paused, successor_id },
      alteradoEm: momentoDe(lida.changed_at),
      canal: lida.changed_channel,
    };
  },
  inserir(escrita, id, alteracao) {
    // Os campos chegam sem tipo: o mesmo formato do comando os lê de novo, um a um.
    const campos = repeticaoNova.parse(alteracao.campos);
    gravar<CamposDaSerie>(escrita, TIPOS.serie, id, alteracao.versao, {
      name: campos.name,
      amount_cents: campos.amount_cents,
      direction: campos.direction ?? "pagar",
      frequency: campos.frequency,
      starts_on: campos.starts_on as DiaCivil,
      month_day: Number(campos.starts_on.slice(8)),
      until_on: campos.until_on as DiaCivil | null,
      alert_time: campos.alert_time,
      paused: false,
      skip_before: null,
      successor_id: null,
      previous_until: null,
      ...nascimento(alteracao),
    });
    aplicar(escrita, conferirRegras(escrita, [id], alteracao), LOTE_DA_REPETICAO);
  },
  atualizar(escrita, id, alteracao) {
    const { paused, until_on, successor_id } = alteracao.campos as {
      paused?: boolean;
      until_on?: DiaCivil | null;
      successor_id?: null;
    };
    const antes = serieGravada(escrita, id);
    if (!antes) return;
    let restaurar: Partial<CamposDaSerie> = {};
    if (successor_id === null && antes.successor_id) {
      // Desfazer a divisão: as ocorrências voltam, e a regra nova deixa de existir.
      const nova = serieGravada(escrita, antes.successor_id);
      for (const conta of todos<CamposDaContaAPagar>(escrita, TIPOS.conta)) {
        if (conta.series_id === antes.successor_id)
          mudar<CamposDaContaAPagar>(
            escrita,
            TIPOS.conta,
            conta.id,
            { series_id: id },
            conta.version,
          );
      }
      escrita.apagar(TIPOS.serie, antes.successor_id);
      restaurar = {
        successor_id: nova?.successor_id ?? null,
        until_on: nova?.previous_until ?? null,
      };
    }
    mudar<CamposDaSerie>(
      escrita,
      TIPOS.serie,
      id,
      {
        ...restaurar,
        ...(until_on !== undefined && { until_on }),
        // Retomar não traz de volta o que passou durante a pausa.
        ...(paused !== undefined && {
          paused,
          ...(!paused && antes.paused && { skip_before: hojeDe(alteracao) }),
        }),
        ...marcas(alteracao),
      },
      alteracao.versao,
    );
    aplicar(escrita, conferirRegras(escrita, [id], alteracao), LOTE_DA_REPETICAO);
  },
  remover() {
    throw new Error("Repetição não se exclui: encerra-se.");
  },
};

interface Divisao {
  name: string;
  amount_cents: number;
  alert_time: string | null;
  previous_id: string;
  /** O vencimento da ocorrência a partir da qual vale. */
  from_on: DiaCivil;
  due_on: DiaCivil;
}

/** "Esta e as próximas": a regra antiga para antes, e uma nova começa nesta ocorrência. */
const serieDividida: EntidadeLocal = {
  ...serie,
  inserir(escrita, id, alteracao) {
    const campos = alteracao.campos as unknown as Divisao;
    const antes = serieGravada(escrita, campos.previous_id);
    if (!antes) return;
    gravar<CamposDaSerie>(escrita, TIPOS.serie, id, alteracao.versao, {
      name: campos.name,
      amount_cents: campos.amount_cents,
      direction: antes.direction,
      frequency: antes.frequency,
      starts_on: campos.due_on,
      // Sem mudar o dia, o original continua: 30 de abril segue sendo "dia 31".
      month_day:
        campos.due_on === campos.from_on ? antes.month_day : Number(campos.due_on.slice(8)),
      until_on: antes.until_on,
      alert_time: campos.alert_time,
      paused: antes.paused,
      skip_before: antes.skip_before,
      successor_id: antes.successor_id,
      previous_until: antes.until_on,
      ...nascimento(alteracao),
    });
    const desde = periodoDe(antes.frequency, campos.from_on);
    for (const conta of todos<CamposDaContaAPagar>(escrita, TIPOS.conta)) {
      if (conta.series_id === antes.id && (conta.series_period ?? "") >= desde)
        mudar<CamposDaContaAPagar>(
          escrita,
          TIPOS.conta,
          conta.id,
          { series_id: id },
          conta.version,
        );
    }
    mudar<CamposDaSerie>(escrita, TIPOS.serie, antes.id, {
      until_on: somarDias(campos.from_on, -1),
      successor_id: id,
      ...marcas(alteracao),
    });
    aplicar(escrita, conferirRegras(escrita, [id], alteracao), LOTE_DA_REPETICAO);
  },
};

function impedimentoDaDivisao(
  leitura: LeituraDaArea,
  _id: Id,
  campos: Readonly<Record<string, unknown>>,
): Impedimento | null {
  const { previous_id, from_on, due_on } = campos as unknown as Divisao;
  const antes = serieGravada(leitura, previous_id);
  const periodo = antes && periodoDe(antes.frequency, from_on);
  const existe =
    antes &&
    todos<CamposDaContaAPagar>(leitura, TIPOS.conta).some(
      (conta) =>
        conta.series_id === antes.id &&
        conta.series_period === periodo &&
        conta.deleted_at === null,
    );
  if (!antes || !existe) {
    return { code: "repeticao_mudou", message: "Esta repetição mudou. Feche e confira." };
  }
  if (periodoDe(antes.frequency, due_on) !== periodo) {
    return {
      code: "dia_fora_do_periodo",
      message: "Para esta e as próximas, o novo dia precisa ficar no mesmo período.",
    };
  }
  return null;
}

/** Há ocorrência por gerar ou acertar? Quem abre o app pergunta antes de mandar gerar. */
const repeticoesPendentes: ConsultaLocal<Record<string, never>, { pendente: boolean }> = {
  entrada: z.strictObject({}),
  carregar: (leitura, _entrada, momento: Momento) => ({
    pendente: conferirRegras(leitura, emUso(leitura), { ...momento, canal: "mac" }).length > 0,
  }),
  montar: (lidos) => lidos,
};

export const consultasDasSeries = { repeticoesPendentes };

const criarRepeticao: ComandoLocal = {
  operacao: "criar",
  entidade: serie,
  sigilosos,
  campos: repeticaoNova,
  regra: (dados) => {
    const { starts_on, until_on } = dados as { starts_on: string; until_on: string | null };
    return until_on && until_on < starts_on
      ? "A repetição precisa acabar depois de começar."
      : null;
  },
};

export const comandosDasSeries: Record<string, ComandoLocal> = {
  criarRepeticao,
  mudarRepeticao: { operacao: "editar", entidade: serie, sigilosos, campos: repeticaoMudada },
  dividirRepeticao: {
    operacao: "criar",
    entidade: serieDividida,
    sigilosos,
    campos: repeticaoDividida,
    impedimento: impedimentoDaDivisao,
  },
  // O que o serviço faz na fila, o app faz ao abrir, em quantos lotes precisar.
  gerarRepeticoes: {
    operacao: "esvaziar",
    entidade: serie,
    esvaziar: (escrita, momento) =>
      aplicar(
        escrita,
        conferirRegras(escrita, emUso(escrita), { ...momento, canal: "mac" }),
        LOTE_DA_REPETICAO,
      ),
  },
};
