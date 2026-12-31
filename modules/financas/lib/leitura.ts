/** As contas do titular, cada uma com o pagamento que vale. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, instante } from "@app/base/tempo";
import type { Canal, Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { Categoria, Conta } from "../dominio.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { tabelas } from "./tabelas.ts";

export interface ContaGuardada extends Conta {
  id: Id;
  version: number;
  horaDoAviso: string | null;
  /** O valor cadastrado; `valor` é o que foi pago, quando há baixa. */
  valorCadastrado: number;
  /** Da baixa que vale. */
  contaBancaria: Id | null;
  categoria: Categoria | null;
  alteradaEm: Date | string;
  canal: Canal;
  excluidaEm: Date | string | null;
  sentido: "pagar" | "receber";
  /** A repetição de que é ocorrência. */
  serie: Id | null;
}

export async function contasDoTitular(
  contexto: Contexto,
  filtro: { ids?: readonly Id[]; comExcluidas?: boolean; sentido?: "pagar" | "receber" } = {},
): Promise<ContaGuardada[]> {
  if (filtro.ids && !filtro.ids.length) return [];
  let consulta = tabelas(contexto)
    .selectFrom("bills")
    .leftJoin("bill_payments", (juncao) =>
      juncao
        .onRef("bill_payments.owner_id", "=", "bills.owner_id")
        .onRef("bill_payments.bill_id", "=", "bills.id")
        .on("bill_payments.undone_at", "is", null),
    )
    // O lançamento da baixa tem o identificador do pagamento.
    .leftJoin("ledger_entries", (juncao) =>
      juncao
        .onRef("ledger_entries.owner_id", "=", "bill_payments.owner_id")
        .onRef("ledger_entries.id", "=", "bill_payments.id"),
    )
    .select([
      "bills.id",
      "bills.version",
      "bills.name",
      "bills.alert_time",
      "bills.amount_cents",
      "ledger_entries.account_id",
      "ledger_entries.category",
      "bills.changed_at",
      "bills.changed_channel",
      "bills.deleted_at",
      "bills.direction",
      "bills.series_id",
      sql<string>`bills.due_on::text`.as("due_on"),
      sql<string | null>`bill_payments.paid_on::text`.as("paid_on"),
      // Paga, o valor é o do pagamento.
      sql<number>`coalesce(bill_payments.amount_cents, bills.amount_cents)`.as("valor"),
    ])
    .where("bills.owner_id", "=", contexto.titular);
  if (!filtro.comExcluidas) consulta = consulta.where("bills.deleted_at", "is", null);
  if (filtro.ids) consulta = consulta.where("bills.id", "in", [...filtro.ids]);
  if (filtro.sentido) consulta = consulta.where("bills.direction", "=", filtro.sentido);
  const linhas = await consulta.execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    nome: linha.name,
    valor: linha.valor,
    vencimento: linha.due_on as DiaCivil,
    horaDoAviso: linha.alert_time,
    valorCadastrado: linha.amount_cents,
    contaBancaria: linha.account_id as Id | null,
    categoria: linha.category,
    pagaEm: linha.paid_on as DiaCivil | null,
    alteradaEm: linha.changed_at,
    canal: linha.changed_channel,
    excluidaEm: linha.deleted_at,
    sentido: linha.direction,
    serie: linha.series_id as Id | null,
  }));
}

export const momento = (valor: Date | string) => instante(new Date(valor).toISOString());

/** O que os avisos precisam saber de uma conta. Quem monta o aplicativo faz a ligação. */
export const contasParaAvisos = {
  async ler(contexto: Contexto, id: Id) {
    const [conta] = await contasDoTitular(contexto, { ids: [id], comExcluidas: true });
    if (!conta) return null;
    const alterada = momento(conta.alteradaEm);
    const excluida = conta.excluidaEm ? momento(conta.excluidaEm) : null;
    return {
      vencimento: conta.vencimento,
      horaDoAviso: conta.horaDoAviso,
      // Paga, excluída ou a receber não avisa.
      ativa: !excluida && !conta.pagaEm && conta.sentido === "pagar",
      mudadaEm: excluida && excluida > alterada ? excluida : alterada,
    };
  },
  /** As que ainda querem aviso: é por elas que a troca de fuso passa. */
  async comAviso(contexto: Contexto): Promise<readonly Id[]> {
    return (await contasDoTitular(contexto, { sentido: "pagar" }))
      .filter((conta) => conta.horaDoAviso && !conta.pagaEm)
      .map(({ id }) => id);
  },
  async nomes(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<string, string>> {
    return new Map((await contasDoTitular(contexto, { ids })).map(({ id, nome }) => [id, nome]));
  },
  async valoresAVista(contexto: Contexto) {
    return !(await preferenciaDeValores(contexto)).oculto;
  },
};
