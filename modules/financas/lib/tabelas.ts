import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";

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
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
