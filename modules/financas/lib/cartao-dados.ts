/**
 * O que se lê dos cartões (MC19-03): cartões, itens, pagamentos e partes do titular, as faturas
 * calculadas a partir deles e o que os cartões põem na soma dos gastos.
 */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type CategoriaDeGasto,
  calcularFaturas,
  datasDaFatura,
  type FaturaCalculada,
} from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

export async function cartoesDoTitular(contexto: Contexto, id?: Id) {
  let consulta = tabelas(contexto)
    .selectFrom("credit_cards")
    .select(["id", "version", "name", "closing_day", "due_day", "changed_at", "changed_channel"])
    .where("owner_id", "=", contexto.titular);
  if (id) consulta = consulta.where("id", "=", id);
  const linhas = await consulta.orderBy("created_at").orderBy("id").execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    nome: linha.name,
    fechamento: linha.closing_day,
    vencimento: linha.due_day,
    alteradoEm: linha.changed_at,
    canal: linha.changed_channel,
  }));
}
export type CartaoGuardado = Awaited<ReturnType<typeof cartoesDoTitular>>[number];

export async function itensDosCartoes(
  contexto: Contexto,
  filtro: { cartao?: Id; id?: Id; compra?: Id; comExcluidos?: boolean } = {},
) {
  let consulta = tabelas(contexto)
    .selectFrom("card_items")
    .select([
      "id",
      "version",
      "card_id",
      "purchase_id",
      "kind",
      "installment",
      "installments",
      "description",
      "category",
      "amount_cents",
      "invoice_month",
      sql<string>`closes_on::text`.as("closes_on"),
      sql<string>`due_on::text`.as("due_on"),
      sql<string>`occurred_on::text`.as("occurred_on"),
      "changed_at",
      "changed_channel",
      "deleted_at",
    ])
    .where("owner_id", "=", contexto.titular);
  if (filtro.cartao) consulta = consulta.where("card_id", "=", filtro.cartao);
  if (filtro.id) consulta = consulta.where("id", "=", filtro.id);
  if (filtro.compra) consulta = consulta.where("purchase_id", "=", filtro.compra);
  if (!filtro.comExcluidos) consulta = consulta.where("deleted_at", "is", null);
  const linhas = await consulta.orderBy("occurred_on").orderBy("id").execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    cartao: linha.card_id as Id,
    compra: linha.purchase_id as Id | null,
    tipo: linha.kind,
    parcela: linha.installment,
    parcelas: linha.installments,
    descricao: linha.description,
    categoria: linha.category,
    valor: linha.amount_cents,
    mes: linha.invoice_month,
    fecha: linha.closes_on as DiaCivil,
    vence: linha.due_on as DiaCivil,
    dia: linha.occurred_on as DiaCivil,
    alteradoEm: linha.changed_at,
    canal: linha.changed_channel,
    excluidoEm: linha.deleted_at,
  }));
}
export type ItemGuardado = Awaited<ReturnType<typeof itensDosCartoes>>[number];

export async function pagamentosDosCartoes(
  contexto: Contexto,
  filtro: { cartao?: Id; id?: Id; lancamento?: Id; comDesfeitos?: boolean } = {},
) {
  let consulta = tabelas(contexto)
    .selectFrom("card_payments")
    .select([
      "id",
      "version",
      "card_id",
      "ledger_id",
      "linked",
      "amount_cents",
      sql<string>`paid_on::text`.as("paid_on"),
      "changed_at",
      "changed_channel",
      "undone_at",
    ])
    .where("owner_id", "=", contexto.titular);
  if (filtro.cartao) consulta = consulta.where("card_id", "=", filtro.cartao);
  if (filtro.id) consulta = consulta.where("id", "=", filtro.id);
  if (filtro.lancamento) consulta = consulta.where("ledger_id", "=", filtro.lancamento);
  if (!filtro.comDesfeitos) consulta = consulta.where("undone_at", "is", null);
  const linhas = await consulta.orderBy("paid_on").orderBy("created_at").execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    cartao: linha.card_id as Id,
    lancamento: linha.ledger_id as Id,
    vinculado: linha.linked,
    valor: linha.amount_cents,
    dia: linha.paid_on as DiaCivil,
    alteradoEm: linha.changed_at,
    canal: linha.changed_channel,
    desfeitoEm: linha.undone_at,
  }));
}

/** As partes dos pagamentos que valem, com o pagamento e o cartão de cada uma. */
export async function partesDosPagamentos(contexto: Contexto, cartao?: Id) {
  let consulta = tabelas(contexto)
    .selectFrom("card_payment_parts as p")
    .innerJoin("card_payments as g", (junta) =>
      junta.onRef("g.owner_id", "=", "p.owner_id").onRef("g.id", "=", "p.payment_id"),
    )
    .select(["p.payment_id", "p.invoice_month", "p.category", "p.amount_cents", "g.card_id"])
    .where("p.owner_id", "=", contexto.titular)
    .where("g.undone_at", "is", null);
  if (cartao) consulta = consulta.where("g.card_id", "=", cartao);
  const linhas = await consulta.execute();
  return linhas.map((linha) => ({
    pagamento: linha.payment_id as Id,
    cartao: linha.card_id as Id,
    mes: linha.invoice_month,
    categoria: linha.category,
    valor: Number(linha.amount_cents),
  }));
}

export type Fatura = FaturaCalculada & { fecha: DiaCivil; vence: DiaCivil };

/** As faturas de um cartão. As datas são as dos itens dela, gravadas quando entraram. */
export function montarFaturas(
  cartao: CartaoGuardado,
  itens: readonly ItemGuardado[],
  partes: Awaited<ReturnType<typeof partesDosPagamentos>>,
): Fatura[] {
  const doCartao = itens.filter((item) => item.cartao === cartao.id);
  return calcularFaturas(
    doCartao,
    partes.filter((parte) => parte.cartao === cartao.id),
  ).map((fatura) => {
    const gravada = doCartao.find((item) => item.mes === fatura.mes);
    const datas = gravada ?? datasDaFatura(fatura.mes, cartao);
    return { ...fatura, fecha: datas.fecha, vence: datas.vence };
  });
}

export async function faturasDoCartaoGuardado(contexto: Contexto, cartao: CartaoGuardado) {
  return montarFaturas(
    cartao,
    await itensDosCartoes(contexto, { cartao: cartao.id }),
    await partesDosPagamentos(contexto, cartao.id),
  );
}

export interface GastoDoCartao {
  /** O lançamento do pagamento; no que o crédito quitou, o cartão. */
  id: Id;
  descricao: string;
  dia: DiaCivil;
  categoria: CategoriaDeGasto;
  valor: number;
}

/**
 * O que os cartões põem na soma dos gastos entre `de` e `ate`: as partes de cada pagamento, no dia
 * do lançamento dele, e o que o crédito quitou, no vencimento. Este último soma zero.
 */
export async function gastosDosCartoes(
  contexto: Contexto,
  de: string,
  ate: string,
): Promise<GastoDoCartao[]> {
  const pagos = await tabelas(contexto)
    .selectFrom("card_payment_parts as p")
    .innerJoin("card_payments as g", (junta) =>
      junta.onRef("g.owner_id", "=", "p.owner_id").onRef("g.id", "=", "p.payment_id"),
    )
    .innerJoin("ledger_entries as l", (junta) =>
      junta.onRef("l.owner_id", "=", "g.owner_id").onRef("l.id", "=", "g.ledger_id"),
    )
    .select([
      "l.id",
      "l.description",
      sql<string>`l.occurred_on::text`.as("dia"),
      "p.category",
      sql<string>`sum(p.amount_cents)`.as("valor"),
    ])
    .where("p.owner_id", "=", contexto.titular)
    .where("g.undone_at", "is", null)
    .where("l.deleted_at", "is", null)
    .where("l.occurred_on", ">=", de)
    .where("l.occurred_on", "<=", ate)
    .groupBy(["l.id", "l.description", "l.occurred_on", "p.category"])
    .execute();
  const gastos: GastoDoCartao[] = pagos.map((linha) => ({
    id: linha.id as Id,
    descricao: linha.description,
    dia: linha.dia as DiaCivil,
    categoria: linha.category,
    valor: Number(linha.valor),
  }));

  // Só há o que o crédito quite onde há item negativo.
  const itens = await itensDosCartoes(contexto);
  const comCredito = new Set(itens.filter((item) => item.valor < 0).map((item) => item.cartao));
  if (!comCredito.size) return gastos;
  const partes = await partesDosPagamentos(contexto);
  const hoje = diaCivilDe(contexto.agora, contexto.fuso);
  for (const cartao of await cartoesDoTitular(contexto)) {
    if (!comCredito.has(cartao.id)) continue;
    for (const { vence, cobertas } of montarFaturas(cartao, itens, partes)) {
      if (vence < de || vence > ate || vence > hoje) continue;
      for (const { categoria, valor } of cobertas) {
        const descricao = `Crédito na fatura de ${cartao.nome}`;
        gastos.push({ id: cartao.id, descricao, dia: vence, categoria, valor });
      }
    }
  }
  return gastos;
}

/** Os lançamentos que são pagamento de fatura: a soma dos gastos usa as partes, e não eles. */
export const lancamentosDeFatura = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("card_payments")
    .select("ledger_id")
    .where("owner_id", "=", contexto.titular)
    .where("undone_at", "is", null);

export const temPagamentoDeFatura = async (contexto: Contexto, lancamento: Id) =>
  (await pagamentosDosCartoes(contexto, { lancamento })).length > 0;

/** O lançamento que um pagamento criou e o desfazer tirou não volta sozinho. */
export async function lancamentoDePagamentoDesfeito(contexto: Contexto, id: Id) {
  const pagamentos = await pagamentosDosCartoes(contexto, { id, comDesfeitos: true });
  return pagamentos.some((pagamento) => pagamento.desfeitoEm !== null && !pagamento.vinculado);
}
