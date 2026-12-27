import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";
import type { Categoria, Limites, Movimento, TipoDeConta } from "../dominio.ts";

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
    direction: Generated<"pagar" | "receber">;
    series_id: Generated<string | null>;
    series_period: Generated<string | null>;
    series_mark: Generated<string | null>;
    adjusted: Generated<boolean>;
    removed_by_series: Generated<boolean>;
  };
  bill_series: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    amount_cents: number;
    direction: "pagar" | "receber";
    frequency: "semanal" | "mensal" | "anual";
    starts_on: string;
    month_day: number;
    until_on: string | null;
    alert_time: string | null;
    paused: Generated<boolean>;
    skip_before: Generated<string | null>;
    successor_id: Generated<string | null>;
    previous_until: Generated<string | null>;
    next_run_on: Generated<string | null>;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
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
  budgets: {
    owner_id: string;
    id: string;
    version: number;
    month: string;
    limits: Limites;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  savings_goals: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    target_cents: number;
    due_on: string;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    deleted_at: Generated<Date | string | null>;
  };
  goal_contributions: {
    owner_id: string;
    id: string;
    version: number;
    goal_id: string;
    amount_cents: number;
    contributed_on: string;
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
