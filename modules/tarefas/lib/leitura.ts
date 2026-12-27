import type { Contexto } from "@app/servidor/modulo";
import type { Selectable } from "kysely";
import { sql } from "kysely";
import type { Tarefa } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

type Linha = Selectable<Tarefa>;

/** Sempre filtrada pelo titular; a política do banco é a segunda barreira. */
export function tarefasDoTitular(
  contexto: Contexto,
  conjunto: "visiveis" | "excluidas" | "todas" = "visiveis",
) {
  const consulta = tabelas(contexto)
    .selectFrom("tasks")
    .select([
      "id",
      "tasks.version",
      "title",
      "description",
      // Dia civil sai como texto: o driver o transformaria em instante no fuso da máquina.
      sql<Linha["due_on"]>`due_on::text`.as("due_on"),
      sql<string | null>`to_char(due_time, 'HH24:MI')`.as("due_time"),
      "status",
    ])
    .where("tasks.owner_id", "=", contexto.titular);
  if (conjunto === "todas") return consulta;
  if (conjunto === "visiveis") return consulta.where("deleted_at", "is", null);
  const limite = new Date(Date.parse(contexto.agora) - 30 * 24 * 60 * 60 * 1000).toISOString();
  return consulta.where("deleted_at", ">", limite);
}

export function tarefasComPosicao(
  contexto: Contexto,
  conjunto: "visiveis" | "excluidas" | "todas" = "visiveis",
) {
  return tarefasDoTitular(contexto, conjunto)
    .leftJoin("task_positions", (j) =>
      j
        .onRef("task_positions.owner_id", "=", "tasks.owner_id")
        .onRef("task_positions.task_id", "=", "tasks.id"),
    )
    .select("task_positions.position");
}
