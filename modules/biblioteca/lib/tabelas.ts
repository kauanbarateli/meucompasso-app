import type { Canal, Contexto } from "@app/servidor/modulo";
import { type ColumnType, type Generated, type Kysely, sql } from "kysely";
import type { Situacao } from "./assistir.ts";

export type TipoDeObra = "book" | "series" | "film";

/** O que vai em `works.reading_session`. */
export interface SessaoGuardada {
  id: string;
  version: number;
  status: "andando" | "pausada";
  /** O tempo dos trechos já fechados. */
  accumulated_ms: number;
  /** O último toque: o começo do trecho em curso, ou a hora da pausa. */
  marked_at: string;
  changed_at: string;
  channel: Canal;
}

interface LinhaVersionada {
  owner_id: string;
  version: number;
  created_at: Date | string;
  changed_at: Date | string;
  changed_channel: Canal;
}

interface Tabelas {
  work_notes: LinhaVersionada & {
    id: string;
    work_id: string;
    note_id: string;
    chapter: number | null;
    page: number | null;
    season: number | null;
    episode: number | null;
    removed_at: Date | string | null;
    removed_with_work: ColumnType<boolean, boolean | undefined, boolean>;
  };
  works: LinhaVersionada & {
    id: string;
    kind: TipoDeObra;
    title: string;
    author: string | null;
    edition: string | null;
    page_count: number | null;
    page_limit: ColumnType<number, never, never>;
    release_year: ColumnType<number | null, number | null | undefined, number | null>;
    duration_minutes: ColumnType<number | null, number | null | undefined, number>;
    season_episodes: ColumnType<
      (number | null)[] | null,
      (number | null)[] | null | undefined,
      (number | null)[]
    >;
    status: ColumnType<Situacao | null, Situacao | null | undefined, Situacao | null>;
    status_at: ColumnType<Date | string | null, Date | string | null | undefined, Date | string>;
    deleted_at: ColumnType<
      Date | string | null,
      Date | string | null | undefined,
      Date | string | null
    >;
    cover_id: ColumnType<number | null, number | null | undefined, number | null>;
    photo_id: ColumnType<string | null, undefined, string | null>;
    pending_photo_id: ColumnType<string | null, undefined, string | null>;
    /** A leitura em andamento deste livro. Ver `sessao.ts`. */
    reading_session: ColumnType<SessaoGuardada | null, string | null | undefined, string | null>;
  };
  progress_entries: LinhaVersionada & {
    id: Generated<string>;
    work_id: string;
    work_kind: Generated<TipoDeObra>;
    page_limit: number;
    read_on: Date | string;
    page: number | null;
    minutes: number | null;
    entry_order: ColumnType<string, never, never>;
    season: ColumnType<number | null, number | null | undefined, number | null>;
    episode: ColumnType<number | null, number | null | undefined, number | null>;
    film_minute: ColumnType<number | null, number | null | undefined, number | null>;
    deleted_at: Date | string | null;
  };
}

export const tabelas = ({ banco }: Contexto) => banco as unknown as Kysely<Tabelas>;

/** Os vínculos de obra com nota do titular, inclusive os desligados. */
export const todasAsNotasDeObras = (contexto: Contexto) =>
  tabelas(contexto).selectFrom("work_notes").where("owner_id", "=", contexto.titular);

/** Todas as obras do titular, de qualquer tipo, inclusive as excluídas. */
export const todasAsObras = (contexto: Contexto) =>
  tabelas(contexto).selectFrom("works").where("owner_id", "=", contexto.titular);

export const obrasPresentes = (contexto: Contexto) =>
  todasAsObras(contexto).where("deleted_at", "is", null);

/** Os livros que a pessoa não excluiu. */
export const obras = (contexto: Contexto) => obrasPresentes(contexto).where("kind", "=", "book");

/** Todos os registros do titular, de livro, série e filme. */
export const todosOsRegistros = (contexto: Contexto) =>
  tabelas(contexto).selectFrom("progress_entries").where("owner_id", "=", contexto.titular);

/** Os registros de obra que não foi excluída. */
const deObraPresente = (contexto: Contexto) =>
  todosOsRegistros(contexto).where((e) =>
    e.not(
      e.exists(
        e
          .selectFrom("works")
          .select("works.id")
          .where("works.owner_id", "=", contexto.titular)
          .whereRef("works.id", "=", "progress_entries.work_id")
          .where("works.deleted_at", "is not", null),
      ),
    ),
  );

/** Os registros de leitura. */
export const registros = (contexto: Contexto) =>
  deObraPresente(contexto).where("work_kind", "=", "book");

/** Os registros de série e filme. */
export const assistidos = (contexto: Contexto) =>
  deObraPresente(contexto).where("work_kind", "in", ["series", "film"]);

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

export const camposDoAssistido = [
  "id",
  "version",
  "work_id",
  "season",
  "episode",
  "film_minute",
  "created_at",
  "entry_order",
  "deleted_at",
] as const;

export const camposDoLivro = [
  "id",
  "version",
  "title",
  "author",
  "edition",
  "page_count",
  "cover_id",
  "photo_id",
] as const;

export const ativos = (contexto: Contexto) => registros(contexto).where("deleted_at", "is", null);
