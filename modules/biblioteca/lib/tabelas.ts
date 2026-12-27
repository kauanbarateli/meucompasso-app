import type { Canal, Contexto } from "@app/servidor/modulo";
import { type ColumnType, type Generated, type Kysely, sql } from "kysely";

interface LinhaVersionada {
  owner_id: string;
  version: number;
  created_at: Date | string;
  changed_at: Date | string;
  changed_channel: Canal;
}

interface Tabelas {
  works: LinhaVersionada & {
    id: string;
    kind: "book";
    title: string;
    author: string | null;
    edition: string | null;
    page_count: number | null;
    page_limit: ColumnType<number, never, never>;
  };
  progress_entries: LinhaVersionada & {
    id: Generated<string>;
    work_id: string;
    work_kind: Generated<"book">;
    page_limit: number;
    read_on: Date | string;
    page: number | null;
    minutes: number | null;
    entry_order: ColumnType<string, never, never>;
    deleted_at: Date | string | null;
  };
}

export const tabelas = ({ banco }: Contexto) => banco as unknown as Kysely<Tabelas>;

export const obras = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("works")
    .where("owner_id", "=", contexto.titular)
    .where("kind", "=", "book");

export const registros = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("progress_entries")
    .where("owner_id", "=", contexto.titular)
    .where("work_kind", "=", "book");

export const diaDoRegistro = sql<string>`read_on::text`.as("read_on");

export const camposDoRegistro = [
  "id",
  "version",
  "work_id",
  "page",
  "minutes",
  "created_at",
  "deleted_at",
  "entry_order",
  diaDoRegistro,
] as const;

export const camposDoLivro = ["id", "version", "title", "author", "edition", "page_count"] as const;

export const ativos = (contexto: Contexto) => registros(contexto).where("deleted_at", "is", null);
