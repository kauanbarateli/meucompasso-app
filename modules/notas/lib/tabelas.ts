import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";

interface Carimbos {
  owner_id: string;
  id: string;
  version: number;
  deleted_at: Date | string | null;
  created_at: Date | string;
  changed_at: Date | string;
  changed_channel: Canal;
}

interface Tabelas {
  notebooks: Carimbos & { name: string };
  notes: Carimbos & {
    notebook_id: string | null;
    title: string;
    content: string;
    first_line: string;
    archived: Generated<boolean>;
  };
  note_versions: Omit<Carimbos, "deleted_at"> & {
    note_id: string;
    title: string;
    content: string;
    written_channel: Canal;
    resolved_at: Date | string | null;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;

/** Sempre filtradas pelo titular; a política do banco é a segunda barreira. */
export const notasDoTitular = (contexto: Contexto) =>
  tabelas(contexto).selectFrom("notes").where("notes.owner_id", "=", contexto.titular);
export const cadernosDoTitular = (contexto: Contexto) =>
  tabelas(contexto).selectFrom("notebooks").where("notebooks.owner_id", "=", contexto.titular);
export const versoesDoTitular = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("note_versions")
    .where("note_versions.owner_id", "=", contexto.titular);
