import type { Canal, Contexto } from "@app/servidor/modulo";
import type { Generated, Kysely } from "kysely";
import type { AparenciaDoPersonagem, IconeDoHabito, Parada } from "../dominio.ts";

export const MOTIVOS = { pausa: "pause", arquivo: "archive" } as const;

interface Tabelas {
  habits: {
    owner_id: string;
    id: string;
    version: number;
    name: string;
    icon: IconeDoHabito;
    started_on: string;
    created_at: Date | string;
    changed_at: Date | string;
    changed_channel: Canal;
  };
  habit_goals: {
    owner_id: string;
    habit_id: string;
    version: Generated<number>;
    effective_from: string;
    weekly_target: number;
    /** Os dias escolhidos, um bit por dia. Zero é "vezes por semana". */
    week_days: Generated<number>;
  };
  habit_marks: {
    owner_id: string;
    habit_id: string;
    version: Generated<number>;
    marked_on: string;
    /** O banco preenche: hoje só existe a marca manual. */
    origin: Generated<"manual">;
    created_at: Date | string;
  };
  habit_contributions: {
    owner_id: string;
    reference: string;
    version: Generated<number>;
    habit_id: string;
    day: string;
    source: "study";
    created_at: Date | string;
    changed_at: Date | string;
  };
  habit_pauses: {
    owner_id: string;
    habit_id: string;
    version: Generated<number>;
    reason: (typeof MOTIVOS)[Parada["motivo"]];
    starts_on: string;
    resumes_on: string | null;
  };
  habit_characters: AparenciaDoPersonagem & {
    owner_id: string;
    version: number;
    changed_at: Date | string;
    changed_channel: Canal;
  };
}

/** A transação do serviço, com os tipos das tabelas deste módulo. */
export const tabelas = (contexto: Contexto) => contexto.banco as unknown as Kysely<Tabelas>;
