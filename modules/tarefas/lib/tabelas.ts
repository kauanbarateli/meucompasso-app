import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";
import type { Situacao } from "../dominio.ts";

interface Tabelas {
  task_positions: {
    owner_id: string;
    task_id: string;
    version: Generated<number>;
    position: string;
  };
  tasks: {
    owner_id: string;
    id: string;
    version: number;
    title: string;
    description: string;
    due_on: string | null;
    due_time: string | null;
    deleted_at: Date | string | null;
    /** O banco preenche na criação: a tarefa nasce em aberto. */
    status: Generated<Situacao>;
    completed_at: Date | string | null;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
