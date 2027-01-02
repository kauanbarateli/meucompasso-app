/**
 * Contas bancárias, lançamentos, transferências e saldo no app sem conta, com as regras do serviço
 * (`razao.ts`). O lançamento de uma baixa e o de um pagamento de fatura seguem presos a eles.
 */
import type { Id } from "@app/base/identificadores";
import type { DiaCivil } from "@app/base/tempo";
import type {
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  Impedimento,
  LeituraDaArea,
} from "@app/sync/area";
import {
  contaBancariaEditada,
  contaBancariaNova,
  lancamentoEditado,
  lancamentoNovo,
  mesPedido,
  restauracao,
} from "../contrato.ts";
import {
  limitesDoMes,
  type Movimento,
  previsto,
  recusaDoLancamento,
  resultadoDoMes,
  saldoDaConta,
  saldoTotal,
} from "../dominio.ts";
import {
  type CamposDaContaAPagar,
  type CamposDaContaBancaria,
  type CamposDoLancamento,
  type CamposDoPagamento,
  type CamposDoPagamentoDaFatura,
  gravado,
  gravar,
  hojeDe,
  id as identificar,
  type Linha,
  marcas,
  momentoDe,
  mudar,
  nascimento,
  porCriacao,
  preferenciaDeValores,
  TIPOS,
  todos,
} from "./local-base.ts";

/** Os campos que o aplicativo não escreve em registro de erro, como no serviço. */
export const sigilosos = [
  "name",
  "amount_cents",
  "initial_cents",
  "description",
  "limits",
  "target_cents",
];

export function contasBancarias(leitura: LeituraDaArea) {
  return todos<CamposDaContaBancaria>(leitura, TIPOS.contaBancaria)
    .sort(porCriacao)
    .map((conta) => ({
      id: conta.id,
      version: conta.version,
      nome: conta.name,
      tipo: conta.kind,
      saldoInicial: conta.initial_cents,
    }));
}

/** A conta a pagar da baixa que vale por este lançamento, enquanto ela segue na lista. */
export function contaDaBaixa(
  leitura: LeituraDaArea,
  lancamento: string,
): Linha<CamposDaContaAPagar> | undefined {
  const pagamento = gravado<CamposDoPagamento>(leitura, TIPOS.pagamento, lancamento);
  if (!pagamento || pagamento.undone_at !== null) return undefined;
  const conta = gravado<CamposDaContaAPagar>(leitura, TIPOS.conta, pagamento.bill_id);
  return conta && conta.deleted_at === null ? conta : undefined;
}

export const temPagamentoDeFatura = (leitura: LeituraDaArea, lancamento: string) =>
  todos<CamposDoPagamentoDaFatura>(leitura, TIPOS.pagamentoDaFatura).some(
    (pagamento) => pagamento.ledger_id === lancamento && pagamento.undone_at === null,
  );

export function lancamentos(
  leitura: LeituraDaArea,
  filtro: { id?: string; de?: DiaCivil; ate?: DiaCivil; comExcluidos?: boolean } = {},
) {
  const { id, de, ate, comExcluidos } = filtro;
  const guardados = id
    ? [gravado<CamposDoLancamento>(leitura, TIPOS.lancamento, id)].filter((linha) => !!linha)
    : todos<CamposDoLancamento>(leitura, TIPOS.lancamento);
  return guardados
    .filter(
      (l) =>
        (comExcluidos || l.deleted_at === null) &&
        (!de || l.occurred_on >= de) &&
        (!ate || l.occurred_on <= ate),
    )
    .map((l) => ({
      id: l.id,
      version: l.version,
      tipo: l.kind,
      valor: l.amount_cents,
      dia: l.occurred_on,
      descricao: l.description,
      categoria: l.category,
      conta: l.account_id,
      destino: l.destination_id,
      daBaixa: l.origin === "conta_a_pagar",
      daContaExcluida: l.origin === "conta_a_pagar" && !contaDaBaixa(leitura, l.id),
      alteradoEm: l.changed_at,
      canal: l.changed_channel,
      excluidoEm: l.deleted_at,
    }));
}
export type LancamentoLocal = ReturnType<typeof lancamentos>[number];

/** O que já aconteceu nas contas até hoje. Sem conta bancária, não muda saldo. */
export const movimentoAte = (leitura: LeituraDaArea, hoje: DiaCivil) =>
  lancamentos(leitura, { ate: hoje }).filter(({ conta }) => conta !== null);

/** A conta bancária citada tem de existir. */
export function contaBancariaInexistente(
  leitura: LeituraDaArea,
  citadas: readonly unknown[],
): Impedimento | null {
  const falta = citadas.some(
    (citada) => typeof citada === "string" && !leitura.registro(TIPOS.contaBancaria, citada),
  );
  return falta
    ? { code: "conta_indisponivel", message: "Esta conta bancária não está disponível." }
    : null;
}

const contaBancaria: EntidadeLocal = {
  tipo: TIPOS.contaBancaria,
  ler(leitura, id) {
    const lida = gravado<CamposDaContaBancaria>(leitura, TIPOS.contaBancaria, id);
    if (!lida) return null;
    const { name, kind, initial_cents } = lida;
    return {
      versao: lida.version,
      campos: { name, kind, initial_cents },
      alteradoEm: momentoDe(lida.changed_at),
      canal: lida.changed_channel,
    };
  },
  inserir(escrita, id, alteracao) {
    gravar(escrita, TIPOS.contaBancaria, id, alteracao.versao, {
      ...alteracao.campos,
      ...nascimento(alteracao),
    });
  },
  atualizar(escrita, id, alteracao) {
    mudar(
      escrita,
      TIPOS.contaBancaria,
      id,
      { ...alteracao.campos, ...marcas(alteracao) },
      alteracao.versao,
    );
  },
  remover() {
    throw new Error("Conta bancária não se exclui.");
  },
};

const camposDe = (lido: LancamentoLocal) => ({
  kind: lido.tipo,
  amount_cents: lido.valor,
  occurred_on: lido.dia,
  description: lido.descricao,
  category: lido.categoria,
  account_id: lido.conta,
  destination_id: lido.destino,
});

export const lancamento: EntidadeLocal = {
  tipo: TIPOS.lancamento,
  ler(leitura, id) {
    const [lido] = lancamentos(leitura, { id });
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: camposDe(lido),
      alteradoEm: momentoDe(lido.alteradoEm),
      canal: lido.canal,
    };
  },
  inserir(escrita, id, alteracao) {
    gravar(escrita, TIPOS.lancamento, id, alteracao.versao, {
      ...alteracao.campos,
      origin: "manual",
      deleted_at: null,
      ...nascimento(alteracao),
    });
  },
  atualizar(escrita, id, alteracao) {
    const conta = contaDaBaixa(escrita, id);
    mudar(
      escrita,
      TIPOS.lancamento,
      id,
      { ...alteracao.campos, ...marcas(alteracao) },
      alteracao.versao,
    );
    // A conta muda de versão junto: a tela dela mostra o que o lançamento diz.
    if (conta) mudar(escrita, TIPOS.conta, conta.id, marcas(alteracao));
  },
  remover(escrita, id, momento) {
    mudar<CamposDoLancamento>(escrita, TIPOS.lancamento, id, { deleted_at: momento.agora });
  },
};

const baixaDesfeita = (leitura: LeituraDaArea, id: string) =>
  (gravado<CamposDoPagamento>(leitura, TIPOS.pagamento, id)?.undone_at ?? null) !== null;

/** O lançamento que um pagamento de fatura criou e o desfazer tirou não volta sozinho. */
function deFaturaDesfeita(leitura: LeituraDaArea, id: string) {
  const pagamento = gravado<CamposDoPagamentoDaFatura>(leitura, TIPOS.pagamentoDaFatura, id);
  return !!pagamento && pagamento.undone_at !== null && !pagamento.linked;
}

/**
 * O excluído que ainda pode voltar. Baixa ou pagamento de fatura desfeitos só voltam pagando de
 * novo, e o que a reversão de um extrato tirou volta importando.
 */
export function restauravel(leitura: LeituraDaArea, lido: Linha<CamposDoLancamento>) {
  if (lido.removed_by_import) return false;
  if (lido.origin === "conta_a_pagar" && baixaDesfeita(leitura, lido.id)) return false;
  return !deFaturaDesfeita(leitura, lido.id);
}

const lancamentoParaRestaurar: EntidadeLocal = {
  ...lancamento,
  ler(leitura, id) {
    const lido = gravado<CamposDoLancamento>(leitura, TIPOS.lancamento, id);
    if (!lido || !restauravel(leitura, lido)) return null;
    return {
      versao: lido.version,
      campos: { deleted: lido.deleted_at !== null },
      alteradoEm: momentoDe(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  atualizar(escrita, id, alteracao) {
    mudar<CamposDoLancamento>(
      escrita,
      TIPOS.lancamento,
      id,
      { deleted_at: null, ...marcas(alteracao) },
      alteracao.versao,
    );
  },
};

/** A entrada que vem de uma baixa é um recebimento. */
const recusaDaBaixa = (tipo: Movimento | undefined) =>
  tipo === "entrada"
    ? {
        code: "lancamento_do_recebimento",
        message: "Este lançamento veio de um valor a receber. Desfaça o recebimento por lá.",
      }
    : {
        code: "lancamento_da_baixa",
        message: "Este lançamento veio de uma conta a pagar. Desfaça o pagamento por lá.",
      };

const recusaDaFatura = {
  code: "lancamento_da_fatura",
  message: "Este lançamento é um pagamento de fatura. Desfaça o pagamento pelo cartão.",
};

/** Na criação e na edição: os dois lados da transferência, e as contas que existem. */
function impedimentoDoLancamento(
  leitura: LeituraDaArea,
  id: Id,
  campos: Readonly<Record<string, unknown>>,
): Impedimento | null {
  const [antes] = lancamentos(leitura, { id });
  const muda = (nome: string, valor: unknown) =>
    campos[nome] !== undefined && campos[nome] !== valor;
  const ganhaDestino = campos.destination_id !== undefined && campos.destination_id !== null;
  const pagamento = antes && gravado<CamposDoPagamento>(leitura, TIPOS.pagamento, id);
  // Valor e dia do lançamento de uma baixa são do pagamento.
  if (antes && pagamento?.undone_at === null) {
    if (muda("amount_cents", antes.valor) || muda("occurred_on", antes.dia) || ganhaDestino)
      return recusaDaBaixa(antes.tipo);
  }
  if (antes && temPagamentoDeFatura(leitura, id)) {
    if (
      muda("amount_cents", antes.valor) ||
      muda("occurred_on", antes.dia) ||
      muda("category", antes.categoria) ||
      ganhaDestino
    )
      return recusaDaFatura;
  }
  const depois = {
    tipo: (campos.kind as Movimento | undefined) ?? antes?.tipo ?? "saida",
    conta:
      campos.account_id === undefined
        ? (antes?.conta ?? null)
        : (campos.account_id as string | null),
    destino:
      campos.destination_id === undefined
        ? (antes?.destino ?? null)
        : (campos.destination_id as string | null),
  };
  const recusa = recusaDoLancamento(depois);
  if (recusa) return { code: "lancamento_invalido", message: recusa };
  return contaBancariaInexistente(leitura, [depois.conta, depois.destino]);
}

function impedimentoDaExclusao(leitura: LeituraDaArea, id: Id): Impedimento | null {
  if (temPagamentoDeFatura(leitura, id)) return recusaDaFatura;
  if (!contaDaBaixa(leitura, id)) return null;
  return recusaDaBaixa(lancamentos(leitura, { id })[0]?.tipo);
}

/** O que o mês diz do dinheiro: saldo, resultado e lançamentos. */
const extratoDoMes: ConsultaLocal<{ mes?: string | undefined }, unknown> = {
  entrada: mesPedido,
  carregar(leitura, entrada, momento) {
    const hoje = hojeDe(momento);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = preferenciaDeValores(leitura);
    const { oculto } = preferencia;
    const bancarias = contasBancarias(leitura);
    // Oculto, nenhum lançamento é lido.
    const doMes = oculto ? [] : lancamentos(leitura, limitesDoMes(mes));
    const movimento = oculto ? [] : movimentoAte(leitura, hoje);
    return {
      ...preferencia,
      temContasBancarias: bancarias.length > 0,
      hoje,
      mes,
      contasBancarias: bancarias.map((conta) => ({
        ...conta,
        saldoInicial: oculto ? null : conta.saldoInicial,
        saldo: oculto ? null : saldoDaConta(conta, movimento, hoje),
      })),
      saldo: oculto ? null : saldoTotal(bancarias, movimento, hoje),
      resultado: oculto ? null : resultadoDoMes(doMes, mes, hoje),
      lancamentos: doMes
        .sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id))
        .map((l) => ({
          id: l.id,
          version: l.version,
          tipo: l.tipo,
          valor: l.valor,
          dia: l.dia,
          descricao: l.descricao,
          categoria: l.categoria,
          conta: l.conta,
          destino: l.destino,
          daBaixa: l.daBaixa,
          daContaExcluida: l.daContaExcluida,
          previsto: previsto(l, hoje),
        })),
    };
  },
  montar: (lidos) => lidos,
};

/**
 * O que a busca mostra de Finanças: os lançamentos. Com os valores ocultos, nada, porque a própria
 * descrição costuma dizer o valor.
 */
export function lancamentosParaBusca(leitura: LeituraDaArea) {
  if (preferenciaDeValores(leitura).oculto) return [];
  return lancamentos(leitura).map((l) => ({
    id: identificar(l.id),
    titulo: l.descricao,
    texto: "",
    origem: null,
    periodo: l.dia.slice(0, 7),
    mudadoEm: momentoDe(l.alteradoEm),
  }));
}

export const consultasDaRazao = { extratoDoMes };

const naBancaria = (
  operacao: "criar" | "editar",
  campos: NonNullable<ComandoLocal["campos"]>,
): ComandoLocal => ({ operacao, entidade: contaBancaria, sigilosos, campos });

export const comandosDaRazao: Record<string, ComandoLocal> = {
  criarContaBancaria: naBancaria("criar", contaBancariaNova),
  editarContaBancaria: naBancaria("editar", contaBancariaEditada),
  criarLancamento: {
    operacao: "criar",
    entidade: lancamento,
    sigilosos,
    campos: lancamentoNovo,
    impedimento: impedimentoDoLancamento,
  },
  editarLancamento: {
    operacao: "editar",
    entidade: lancamento,
    sigilosos,
    campos: lancamentoEditado,
    impedimento: impedimentoDoLancamento,
  },
  excluirLancamento: {
    operacao: "excluir",
    entidade: lancamento,
    impedimento: impedimentoDaExclusao,
  },
  restaurarLancamento: {
    operacao: "editar",
    entidade: lancamentoParaRestaurar,
    campos: restauracao,
  },
};
