import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Kysely } from "kysely";

interface Tabelas {
  projects: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    description: string;
    archived: boolean;
    cover_id: string | null;
    cover_scene: string | null;
    pending_cover_id: string | null;
    deleted_at: Date | string | null;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  project_links: {
    owner_id: string;
    id: string;
    version: number;
    project_id: string;
    kind: string;
    target_id: string;
    removed_at: Date | string | null;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  project_clickup_tasks: {
    owner_id: string;
    task_id: string;
    project_id: string | null;
    version: number;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  project_delegations: {
    owner_id: string;
    id: string;
    task_id: string;
    connection_id: string;
    project_id: string | null;
    recipients: unknown;
    removed_self: boolean;
    created_at: Date | string;
    confirmed_at: Date | string | null;
    version: number;
  };
  project_tasks: {
    owner_id: string;
    task_id: string;
    project_id: string | null;
    version: number;
    changed_at: Date | string;
    changed_channel: Canal;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
