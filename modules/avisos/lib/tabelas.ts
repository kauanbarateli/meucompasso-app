import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";
import type { AntecedenciaDeCompromisso, AntecedenciaGravada } from "../dominio.ts";

type Data = Date | string;

interface Tabelas {
  notices: {
    owner_id: string;
    id: string;
    version: Generated<number>;
    item_type: string;
    item_id: string;
    mark: string;
    due_at: Data;
    snoozed_until: Data | null;
    rang_at: Data | null;
    seen_at: Data | null;
    canceled: Generated<boolean>;
    email_pending: Generated<boolean>;
    email_requested: Generated<boolean>;
    created_at: Data;
    changed_at: Data;
    changed_channel: Canal;
  };
  notice_choices: {
    owner_id: string;
    item_id: string;
    version: number;
    item_type: string;
    lead: AntecedenciaGravada | null;
    hour: string | null;
    chosen_at: Data;
    changed_channel: Canal;
  };
  notice_types: {
    owner_id: string;
    id: string;
    version: number;
    item_type: string;
    enabled: boolean;
    email_enabled: Generated<boolean>;
    lead: AntecedenciaDeCompromisso | null;
    changed_at: Data;
    changed_channel: Canal;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
