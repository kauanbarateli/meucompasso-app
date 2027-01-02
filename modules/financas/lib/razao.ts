/** Contas bancárias e lançamentos do titular, e como o caminho de comandos os lê e grava. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, instante } from "@app/base/tempo";
import type {
  Campos,
  Canal,
  Contexto,
  Entidade,
  Impedimento,
  RegistroMudado,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type Categoria,
  DIAS_PARA_DESFAZER_EXCLUSAO,
  type Lancamento,
  type Movimento,
  recusaDoLancamento,
  type TipoDeConta,
} from "../dominio.ts";
import { lancamentoDePagamentoDesfeito, temPagamentoDeFatura } from "./cartao-dados.ts";
import { tabelas } from "./tabelas.ts";

export async function contasBancariasDoTitular(contexto: Contexto, id?: Id) {
  let consulta = tabelas(contexto)
    .selectFrom("bank_accounts")
    .select(["id", "version", "name", "kind", "initial_cents", "changed_at", "changed_channel"])
    .where("owner_id", "=", contexto.titular);
  if (id) consulta = consulta.where("id", "=", id);
  const linhas = await consulta.orderBy("created_at").orderBy("id").execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    nome: linha.name,
    tipo: linha.kind,
    saldoInicial: linha.initial_cents,
    alteradaEm: linha.changed_at,
    canal: linha.changed_channel,
  }));
}

export interface LancamentoGuardado extends Lancamento {
  id: Id;
  version: number;
  descricao: string;
  categoria: Categoria | null;
  daBaixa: boolean;
  daContaExcluida: boolean;
  alteradoEm: Date | string;
  canal: Canal;
  excluidoEm: Date | string | null;
}

export async function lancamentosDoTitular(
  contexto: Contexto,
  filtro: { id?: Id; de?: DiaCivil; ate?: DiaCivil; comExcluidos?: boolean } = {},
): Promise<LancamentoGuardado[]> {
  let consulta = tabelas(contexto)
    .selectFrom("ledger_entries")
    .select([
      "id",
      "version",
      "kind",
      "amount_cents",
      sql<string>`occurred_on::text`.as("occurred_on"),
      "description",
      "category",
      "account_id",
      "destination_id",
      "origin",
      "changed_at",
      "changed_channel",
      "deleted_at",
    ])
    .where("owner_id", "=", contexto.titular);
  if (!filtro.comExcluidos) consulta = consulta.where("deleted_at", "is", null);
  if (filtro.id) consulta = consulta.where("id", "=", filtro.id);
  if (filtro.de) consulta = consulta.where("occurred_on", ">=", filtro.de);
  if (filtro.ate) consulta = consulta.where("occurred_on", "<=", filtro.ate);
  const linhas = await consulta.execute();
  const comConta = await baixasComConta(
    contexto,
    linhas.filter(({ origin }) => origin === "conta_a_pagar").map(({ id }) => id),
  );
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    tipo: linha.kind,
    valor: linha.amount_cents,
    dia: linha.occurred_on as DiaCivil,
    descricao: linha.description,
    categoria: linha.category,
    conta: linha.account_id,
    destino: linha.destination_id,
    daBaixa: linha.origin === "conta_a_pagar",
    daContaExcluida: linha.origin === "conta_a_pagar" && !comConta.has(linha.id),
    alteradoEm: linha.changed_at,
    canal: linha.changed_channel,
    excluidoEm: linha.deleted_at,
  }));
}

/**
 * O que já aconteceu nas contas, somado no banco por tipo e contas. Cada linha vale por todos os
 * lançamentos iguais, e o saldo passa pela mesma regra, sem trazer um a um.
 */
export async function movimentoAte(contexto: Contexto, hoje: DiaCivil): Promise<Lancamento[]> {
  const linhas = await tabelas(contexto)
    .selectFrom("ledger_entries")
    .select(["kind", "account_id", "destination_id", sql<string>`sum(amount_cents)`.as("valor")])
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "is", null)
    .where("occurred_on", "<=", hoje)
    // Sem conta bancária, não muda saldo.
    .where("account_id", "is not", null)
    .groupBy(["kind", "account_id", "destination_id"])
    .execute();
  return linhas.map((linha) => ({
    tipo: linha.kind,
    valor: Number(linha.valor),
    dia: hoje,
    conta: linha.account_id,
    destino: linha.destination_id,
  }));
}

/** A conta bancária citada tem de existir e ser deste titular. */
export async function contaBancariaInexistente(
  contexto: Contexto,
  citadas: readonly (Id | null | undefined)[],
): Promise<Impedimento | null> {
  for (const id of citadas) {
    if (id && !(await contasBancariasDoTitular(contexto, id)).length) {
      return { code: "conta_indisponivel", message: "Esta conta bancária não está disponível." };
    }
  }
  return null;
}

const momento = (valor: Date | string) => instante(new Date(valor).toISOString());
const semRemocao = async () => {
  throw new Error("Conta bancária não se exclui.");
};

export const contaBancaria: Entidade = {
  tipo: "conta_bancaria",
  async ler(contexto, id) {
    const [lida] = await contasBancariasDoTitular(contexto, id);
    if (!lida) return null;
    return {
      versao: lida.version,
      campos: { name: lida.nome, kind: lida.tipo, initial_cents: lida.saldoInicial },
      alteradoEm: momento(lida.alteradaEm),
      canal: lida.canal,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { name, kind, initial_cents } = campos as {
      name: string;
      kind: TipoDeConta;
      initial_cents: number;
    };
    await tabelas(contexto)
      .insertInto("bank_accounts")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        name,
        kind,
        initial_cents,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .updateTable("bank_accounts")
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  remover: semRemocao,
};

const camposDe = (lido: LancamentoGuardado) => ({
  kind: lido.tipo,
  amount_cents: lido.valor,
  occurred_on: lido.dia,
  description: lido.descricao,
  category: lido.categoria,
  account_id: lido.conta,
  destination_id: lido.destino,
});

/** A baixa ativa liga a edição do lançamento à versão da conta que a pessoa vê. */
async function contaDaBaixa(contexto: Contexto, id: Id) {
  return tabelas(contexto)
    .selectFrom("bill_payments")
    .innerJoin("bills", (junta) =>
      junta
        .onRef("bills.owner_id", "=", "bill_payments.owner_id")
        .onRef("bills.id", "=", "bill_payments.bill_id"),
    )
    .select(["bills.id", "bills.version"])
    .where("bill_payments.owner_id", "=", contexto.titular)
    .where("bill_payments.id", "=", id)
    .where("bill_payments.undone_at", "is", null)
    .where("bills.deleted_at", "is", null)
    .executeTakeFirst();
}

/** O diário leva também a conta cuja versão muda junto com o lançamento. */
export async function contaMudadaPeloLancamento(
  contexto: Contexto,
  id: Id,
): Promise<readonly RegistroMudado[]> {
  const conta = await contaDaBaixa(contexto, id);
  return conta ? [{ tipo: "contaapagar", id: conta.id as Id, versao: conta.version + 1 }] : [];
}

export const lancamento: Entidade = {
  tipo: "lancamento",
  async ler(contexto, id) {
    const [lido] = await lancamentosDoTitular(contexto, { id });
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: camposDe(lido),
      alteradoEm: momento(lido.alteradoEm),
      canal: lido.canal,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const novo = campos as ReturnType<typeof camposDe>;
    await tabelas(contexto)
      .insertInto("ledger_entries")
      .values({
        ...novo,
        owner_id: contexto.titular,
        id,
        version: versao,
        origin: "manual",
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const banco = tabelas(contexto);
    const conta = await contaDaBaixa(contexto, id);
    await banco
      .updateTable("ledger_entries")
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    if (conta) {
      await banco
        .updateTable("bills")
        .set({ version: conta.version + 1, changed_at: agora, changed_channel: canal })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", conta.id)
        .execute();
    }
  },
  async remover(contexto, id) {
    await tabelas(contexto)
      .updateTable("ledger_entries")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .execute();
  },
};

async function baixaDesfeita(contexto: Contexto, id: Id) {
  const desfeito = await tabelas(contexto)
    .selectFrom("bill_payments")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .where("undone_at", "is not", null)
    .executeTakeFirst();
  return desfeito !== undefined;
}

/** Para o desfazer da exclusão. */
export const lancamentoParaRestaurar: Entidade = {
  ...lancamento,
  async ler(contexto, id) {
    const [lido] = await lancamentosDoTitular(contexto, { id, comExcluidos: true });
    // O pagamento desfeito só volta pagando de novo. O excluído junto da conta volta por aqui.
    if (!lido || (lido.daBaixa && (await baixaDesfeita(contexto, id)))) return null;
    if (await lancamentoDePagamentoDesfeito(contexto, id)) return null;
    const limite = Date.parse(contexto.agora) - DIAS_PARA_DESFAZER_EXCLUSAO * 86_400_000;
    if (lido.excluidoEm && new Date(lido.excluidoEm).getTime() <= limite) return null;
    return {
      versao: lido.version,
      campos: { deleted: lido.excluidoEm !== null },
      alteradoEm: momento(lido.alteradoEm),
      canal: lido.canal,
    };
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("ledger_entries")
      .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** As baixas cuja conta a pagar segue na lista. Excluída a conta, o lançamento fica solto. */
async function baixasComConta(contexto: Contexto, ids: readonly string[]) {
  if (!ids.length) return new Set<string>();
  const linhas = await tabelas(contexto)
    .selectFrom("bill_payments")
    .innerJoin("bills", (junta) =>
      junta
        .onRef("bills.owner_id", "=", "bill_payments.owner_id")
        .onRef("bills.id", "=", "bill_payments.bill_id"),
    )
    .select("bill_payments.id")
    .where("bill_payments.owner_id", "=", contexto.titular)
    .where("bill_payments.id", "in", [...ids])
    .where("bill_payments.undone_at", "is", null)
    .where("bills.deleted_at", "is", null)
    .execute();
  return new Set<string>(linhas.map(({ id }) => id));
}

/** O lançamento de uma baixa que ainda vale: data e valor são do pagamento. */
async function presoABaixa(contexto: Contexto, id: Id) {
  const pagamento = await tabelas(contexto)
    .selectFrom("bill_payments")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .where("undone_at", "is", null)
    .executeTakeFirst();
  return pagamento !== undefined;
}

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

/** O lançamento de um pagamento de fatura: valor, dia e categoria são do pagamento. */
const recusaDaFatura = {
  code: "lancamento_da_fatura",
  message: "Este lançamento é um pagamento de fatura. Desfaça o pagamento pelo cartão.",
};

/** Na criação e na edição: os dois lados da transferência, e as contas que existem. */
export async function impedimentoDoLancamento(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const [antes] = await lancamentosDoTitular(contexto, { id });
  if (antes && (await presoABaixa(contexto, id))) {
    const mudaDoPagamento =
      (campos.amount_cents !== undefined && campos.amount_cents !== antes.valor) ||
      (campos.occurred_on !== undefined && campos.occurred_on !== antes.dia) ||
      (campos.destination_id !== undefined && campos.destination_id !== null);
    if (mudaDoPagamento) return recusaDaBaixa(antes.tipo);
  }
  if (antes && (await temPagamentoDeFatura(contexto, id))) {
    const mudaDaFatura =
      (campos.amount_cents !== undefined && campos.amount_cents !== antes.valor) ||
      (campos.occurred_on !== undefined && campos.occurred_on !== antes.dia) ||
      (campos.category !== undefined && campos.category !== antes.categoria) ||
      (campos.destination_id !== undefined && campos.destination_id !== null);
    if (mudaDaFatura) return recusaDaFatura;
  }
  const depois = {
    tipo: (campos.kind as Movimento | undefined) ?? antes?.tipo ?? "saida",
    conta: campos.account_id === undefined ? (antes?.conta ?? null) : (campos.account_id as Id),
    destino:
      campos.destination_id === undefined
        ? (antes?.destino ?? null)
        : (campos.destination_id as Id),
  };
  const recusa = recusaDoLancamento(depois);
  if (recusa) return { code: "lancamento_invalido", message: recusa };
  return contaBancariaInexistente(contexto, [depois.conta as Id, depois.destino as Id]);
}

export async function impedimentoDaExclusao(
  contexto: Contexto,
  id: Id,
): Promise<Impedimento | null> {
  if (await temPagamentoDeFatura(contexto, id)) return recusaDaFatura;
  if (!(await baixasComConta(contexto, [id])).has(id)) return null;
  const [antes] = await lancamentosDoTitular(contexto, { id });
  return recusaDaBaixa(antes?.tipo);
}
