import type { Contexto } from "@app/servidor/modulo";
import type { Selectable } from "kysely";
import { sql } from "kysely";
import type { Tarefa } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

type Linha = Selectable<Tarefa>;

/** Sempre filtrada pelo titular; a política do banco é a segunda barreira. */
export function tarefasDoTitular(contexto: Contexto) {
  return tabelas(contexto)
    .selectFrom("tasks")
    .select([
      "id",
      "version",
      "title",
      "description",
      // Dia civil sai como texto: o driver o transformaria em instante no fuso da máquina.
      sql<Linha["due_on"]>`due_on::text`.as("due_on"),
      "status",
    ])
    .where("owner_id", "=", contexto.titular);
}
