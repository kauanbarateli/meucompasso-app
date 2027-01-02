/**
 * As Excluídas de Finanças no app sem conta. Aqui não há prazo: o excluído fica até a pessoa
 * esvaziar. Esvaziar só apaga o que já tinha saído de toda soma, então saldo, total e fatura do
 * que continua vivo não mudam.
 */
import type { DiaCivil } from "@app/base/tempo";
import type {
  ComandoLocal,
  ConsultaLocal,
  EscritaDaArea,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import { semEntrada, type TipoExcluidoDeFinancas } from "../contrato.ts";
import {
  type CamposDaCompra,
  type CamposDaContaAPagar,
  type CamposDaMeta,
  type CamposDoAporte,
  type CamposDoItem,
  type CamposDoLancamento,
  type CamposDoPagamento,
  gravado,
  gravar,
  type Linha,
  preferenciaDeValores,
  TIPOS,
  todos,
} from "./local-base.ts";
import { lancamento, restauravel } from "./local-razao.ts";

/** Quantas gravações cabem num só pedido à cópia; o que passar segue no próximo. */
export const LOTE_DO_ESVAZIAR = 500;

interface Passo {
  tipo: string;
  id: string;
  /** Fica no lugar do que seria apagado. */
  lapide?: () => void;
}

interface Excluido {
  tipo: TipoExcluidoDeFinancas;
  id: string;
  nome: string;
  version: number;
  valor: number;
  data: DiaCivil;
  /** Quando saiu. */
  em: string;
  /** O que apagar, com o registro que aparece na lista por último. */
  passos: (escrita?: EscritaDaArea) => Passo[];
}

type Apagado<T> = Linha<T> & { deleted_at: string };
const apagados = <T extends { deleted_at: string | null }>(leitura: LeituraDaArea, tipo: string) =>
  todos<T>(leitura, tipo).filter((linha): linha is Apagado<T> => linha.deleted_at !== null);

/**
 * A ocorrência de uma repetição não some: sobra o período que ela ocupava, sem nome nem valor,
 * para não nascer de novo.
 */
function lapide(escrita: EscritaDaArea, conta: Linha<CamposDaContaAPagar>) {
  const { id, version, ...campos } = conta;
  gravar<CamposDaContaAPagar>(escrita, TIPOS.conta, id, version + 1, {
    ...campos,
    name: "",
    amount_cents: 0,
    alert_time: null,
    adjusted: true,
    removed_by_series: false,
    emptied: true,
  });
}

function contasExcluidas(leitura: LeituraDaArea): Excluido[] {
  const pagamentos = todos<CamposDoPagamento>(leitura, TIPOS.pagamento);
  return apagados<CamposDaContaAPagar>(leitura, TIPOS.conta)
    .filter((conta) => !conta.removed_by_series && !conta.emptied)
    .map((conta) => ({
      tipo: "contaAPagar",
      id: conta.id,
      nome: conta.name,
      version: conta.version,
      valor: conta.amount_cents,
      data: conta.due_on,
      em: conta.deleted_at,
      passos: (escrita) => [
        ...pagamentos
          .filter((pago) => pago.bill_id === conta.id)
          .flatMap((pago) => {
            const lancado = gravado<CamposDoLancamento>(leitura, TIPOS.lancamento, pago.id);
            return [
              // O lançamento que continua valendo fica: o dinheiro saiu de verdade.
              ...(lancado && lancado.deleted_at !== null
                ? [{ tipo: TIPOS.lancamento, id: pago.id }]
                : []),
              { tipo: TIPOS.pagamento, id: pago.id },
            ];
          }),
        {
          tipo: TIPOS.conta,
          id: conta.id,
          ...(conta.series_id !== null && escrita && { lapide: () => lapide(escrita, conta) }),
        },
      ],
    }));
}

function lancamentosExcluidos(leitura: LeituraDaArea): Excluido[] {
  return apagados<CamposDoLancamento>(leitura, TIPOS.lancamento)
    .filter((lido) => restauravel(leitura, lido))
    .map((lido) => ({
      tipo: "lancamento",
      id: lido.id,
      nome: lido.description,
      version: lido.version,
      valor: lido.amount_cents,
      data: lido.occurred_on,
      em: lido.deleted_at,
      passos: () => [
        // Sem o lançamento, a baixa dele não pode continuar valendo.
        ...(gravado<CamposDoPagamento>(leitura, TIPOS.pagamento, lido.id)
          ? [{ tipo: TIPOS.pagamento, id: lido.id }]
          : []),
        { tipo: TIPOS.lancamento, id: lido.id },
      ],
    }));
}

function comprasExcluidas(leitura: LeituraDaArea): Excluido[] {
  const itens = todos<CamposDoItem>(leitura, TIPOS.item);
  // A compra parcelada aparece uma vez: as parcelas vão com ela.
  const compras: Excluido[] = apagados<CamposDaCompra>(leitura, TIPOS.compra).map((compra) => ({
    tipo: "compra",
    id: compra.id,
    nome: compra.description,
    version: compra.version,
    valor: compra.amount_cents,
    data: compra.bought_on,
    em: compra.deleted_at,
    passos: () => [
      ...itens
        .filter((item) => item.purchase_id === compra.id)
        .map((item) => ({ tipo: TIPOS.item, id: item.id })),
      { tipo: TIPOS.compra, id: compra.id },
    ],
  }));
  const avulsos: Excluido[] = apagados<CamposDoItem>(leitura, TIPOS.item)
    .filter((item) => item.purchase_id === null)
    .map((item) => ({
      tipo: "itemDaFatura",
      id: item.id,
      nome: item.description,
      version: item.version,
      valor: item.amount_cents,
      data: item.occurred_on,
      em: item.deleted_at,
      passos: () => [{ tipo: TIPOS.item, id: item.id }],
    }));
  return [...compras, ...avulsos];
}

function metasExcluidas(leitura: LeituraDaArea): Excluido[] {
  const aportes = todos<CamposDoAporte>(leitura, TIPOS.aporte);
  const metas: Excluido[] = apagados<CamposDaMeta>(leitura, TIPOS.meta).map((meta) => ({
    tipo: "meta",
    id: meta.id,
    nome: meta.name,
    version: meta.version,
    valor: meta.target_cents,
    data: meta.due_on,
    em: meta.deleted_at,
    passos: () => [
      ...aportes
        .filter((aporte) => aporte.goal_id === meta.id)
        .map((aporte) => ({ tipo: TIPOS.aporte, id: aporte.id })),
      { tipo: TIPOS.meta, id: meta.id },
    ],
  }));
  // O aporte de uma meta excluída vai com a meta.
  const soltos: Excluido[] = apagados<CamposDoAporte>(leitura, TIPOS.aporte).flatMap((aporte) => {
    const meta = gravado<CamposDaMeta>(leitura, TIPOS.meta, aporte.goal_id);
    if (!meta || meta.deleted_at !== null) return [];
    return [
      {
        tipo: "aporte" as const,
        id: aporte.id,
        nome: meta.name,
        version: aporte.version,
        valor: aporte.amount_cents,
        data: aporte.contributed_on,
        em: aporte.deleted_at,
        passos: () => [{ tipo: TIPOS.aporte, id: aporte.id }],
      },
    ];
  });
  return [...metas, ...soltos];
}

/** O que está nas Excluídas, do que saiu por último ao mais antigo. */
const excluidos = (leitura: LeituraDaArea) =>
  [
    ...contasExcluidas(leitura),
    ...lancamentosExcluidos(leitura),
    ...comprasExcluidas(leitura),
    ...metasExcluidas(leitura),
  ].sort((a, b) => b.em.localeCompare(a.em) || b.id.localeCompare(a.id));

const financasExcluidas: ConsultaLocal<object, unknown> = {
  entrada: semEntrada,
  carregar(leitura) {
    const { oculto } = preferenciaDeValores(leitura);
    return {
      itens: excluidos(leitura).map(({ tipo, id, nome, version, valor, data }) => ({
        tipo,
        id,
        nome,
        version,
        valor: oculto ? null : valor,
        data,
      })),
    };
  },
  montar: (lidos) => lidos,
};

/**
 * Apaga o que estava na lista quando o pedido chegou. Cada item vai inteiro numa transação; diz se
 * sobrou para a próxima.
 */
function esvaziar(escrita: EscritaDaArea, { agora }: Momento): boolean {
  const feitos = new Set<string>();
  for (const { em, passos } of excluidos(escrita)) {
    if (em > agora) continue;
    if (feitos.size >= LOTE_DO_ESVAZIAR) return true;
    for (const { tipo, id, lapide } of passos(escrita)) {
      const chave = `${tipo}~${id}`;
      if (feitos.has(chave)) continue;
      feitos.add(chave);
      if (lapide) lapide();
      else escrita.apagar(tipo, id);
    }
  }
  return false;
}

export const consultasDasExcluidas = { financasExcluidas };

export const comandosDasExcluidas: Record<string, ComandoLocal> = {
  esvaziarFinancasExcluidas: { operacao: "esvaziar", entidade: lancamento, esvaziar },
};
