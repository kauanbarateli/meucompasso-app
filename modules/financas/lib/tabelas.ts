import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";
import type { Categoria, Movimento, TipoDeConta } from "../dominio.ts";

interface Tabelas {
  bills: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    amount_cents: number;
    due_on: string;
    alert_time: string | null;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    deleted_at: Generated<Date | string | null>;
  };
  bill_payments: {
    owner_id: string;
    id: string;
    version: Generated<number>;
    bill_id: string;
    amount_cents: number;
    paid_on: string;
    created_at: Date | string;
    undone_at: Generated<Date | string | null>;
  };
  bank_accounts: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    kind: TipoDeConta;
    initial_cents: number;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  ledger_entries: {
    owner_id: string;
    id: string;
    version: Generated<number>;
    kind: Movimento;
    amount_cents: number;
    occurred_on: string;
    description: string;
    category: Categoria | null;
    account_id: string | null;
    destination_id: string | null;
    origin: "manual" | "conta_a_pagar";
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    deleted_at: Generated<Date | string | null>;
  };
  money_preferences: {
    owner_id: string;
    version: number;
    hidden: boolean;
    changed_at: Date | string;
    changed_channel: Canal;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
