import type { Contexto } from "@app/servidor/modulo";
import type { Kysely } from "kysely";

interface Tabelas {
  search_entries: {
    owner_id: string;
    entity_type: string;
    entity_id: string;
    version: number;
    /** Palavras distintas sem acento nem maiúscula, cada uma precedida de um espaço. */
    title_words: string;
    words: string;
    changed_at: Date | string;
  };
  search_recents: {
    owner_id: string;
    id: string;
    version: number;
    entity_type: string;
    entity_id: string;
    opened_at: Date | string;
  };
  shortcut_choices: {
    owner_id: string;
    combos: string;
    version: number;
    changed_at: Date | string;
    changed_channel: string;
  };
  jobs: { owner_id: string; kind: string; entity_type: string; status: string };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
