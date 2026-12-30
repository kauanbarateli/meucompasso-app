import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";
import type {
  Categoria,
  CategoriaDeGasto,
  Limites,
  Movimento,
  TipoDeConta,
  TipoDeItem,
} from "../dominio.ts";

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
  credit_cards: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    closing_day: number;
    due_day: number;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  card_purchases: {
    owner_id: string;
    id: string;
    version: number;
    card_id: string;
    description: string;
    category: CategoriaDeGasto;
    amount_cents: number;
    installments: number;
    bought_on: string;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    deleted_at: Generated<Date | string | null>;
  };
  card_items: {
    owner_id: string;
    id: string;
    version: Generated<number>;
    card_id: string;
    purchase_id: string | null;
    kind: TipoDeItem;
    installment: number | null;
    installments: number | null;
    description: string;
    category: CategoriaDeGasto;
    amount_cents: number;
    invoice_month: string;
    closes_on: string;
    due_on: string;
    occurred_on: string;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    deleted_at: Generated<Date | string | null>;
  };
  card_payments: {
    owner_id: string;
    id: string;
    version: number;
    card_id: string;
    ledger_id: string;
    linked: boolean;
    amount_cents: number;
    paid_on: string;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    undone_at: Generated<Date | string | null>;
  };
  card_payment_parts: {
    owner_id: string;
    payment_id: string;
    invoice_month: string;
    category: CategoriaDeGasto;
    version: Generated<number>;
    // bigint: o banco devolve como texto.
    amount_cents: number | string;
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
  statement_import_maps: {
    owner_id: string;
    version: Generated<number>;
    account_id: string;
    mapping: unknown;
    ofx_bank_id: Generated<string | null>;
    ofx_branch_id: Generated<string | null>;
    ofx_account_id: Generated<string | null>;
    changed_at: Date | string;
  };
  statement_import_batches: {
    owner_id: string;
    id: string;
    account_id: string;
    version: Generated<number>;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
    reverted_at: Generated<Date | string | null>;
    known_rows: Generated<number>;
    error_rows: Generated<number>;
    ignored_rows: Generated<number>;
  };
  statement_import_rows: {
    owner_id: string;
    version: Generated<number>;
    batch_id: string;
    account_id: string;
    row_number: number;
    ofx_bank_id: Generated<string | null>;
    ofx_branch_id: Generated<string | null>;
    ofx_account_id: Generated<string | null>;
    ofx_fitid: Generated<string | null>;
    occurred_on: string;
    /** Nula na linha revertida. */
    description: string | null;
    amount_cents: number;
    occurrence: number;
    action: "create" | "link" | "pay";
    assigned_account: Generated<boolean>;
    kept_reason: Generated<"alterado" | "fatura" | "outro_extrato" | null>;
    entry_id: string | null;
    entry_version: number | null;
    bill_id: string | null;
    bill_version: number | null;
    payment_id: string | null;
    payment_version: number | null;
    reverted_at: Generated<Date | string | null>;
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
