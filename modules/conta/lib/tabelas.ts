/** As tabelas da conta, como o serviço as vê. */
import type { Canal, Transacao } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";

interface Tabelas {
  policy_acceptances: {
    owner_id: string;
    document: string;
    text_version: number;
    accepted_at: Date | string;
  };
  accounts: {
    owner_id: string;
    version: number;
    timezone: string;
    created_at: Date | string;
    declined_timezones: Generated<string[]>;
    changed_at: Generated<Date | string | null>;
    changed_channel: Generated<Canal | null>;
  };
}

export const tabelas = (banco: Transacao) => banco as unknown as Kysely<Tabelas>;
