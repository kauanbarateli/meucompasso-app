import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";

interface Tabelas {
  captures: {
    owner_id: string;
    id: string;
    version: number;
    content: string;
    archived: Generated<boolean>;
    destination_type: string | null;
    destination_id: string | null;
    converted_at: Date | string | null;
    deleted_at: Date | string | null;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;

/** Sempre filtrada pelo titular; a política do banco é a segunda barreira. */
export const capturasDoTitular = (contexto: Contexto) =>
  tabelas(contexto).selectFrom("captures").where("owner_id", "=", contexto.titular);
