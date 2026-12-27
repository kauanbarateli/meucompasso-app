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
      "version",
      "title",
      "description",
      // Dia civil sai como texto: o driver o transformaria em instante no fuso da máquina.
      sql<Linha["due_on"]>`due_on::text`.as("due_on"),
      sql<string | null>`to_char(due_time, 'HH24:MI')`.as("due_time"),
      "status",
    ])
    .where("owner_id", "=", contexto.titular);
  if (conjunto === "todas") return consulta;
  if (conjunto === "visiveis") return consulta.where("deleted_at", "is", null);
  const limite = new Date(Date.parse(contexto.agora) - 30 * 24 * 60 * 60 * 1000).toISOString();
  return consulta.where("deleted_at", ">", limite);
}
