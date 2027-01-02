/** As linhas de projetos e vínculos do titular. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { tabelas } from "./tabelas.ts";

export const projetoGuardado = (contexto: Contexto, id: Id) =>
  tabelas(contexto)
    .selectFrom("projects")
    .select([
      "id",
      "version",
      "name",
      "description",
      "archived",
      "cover_id",
      "cover_scene",
      "pending_cover_id",
      "deleted_at",
      "created_at",
      "changed_at",
      "changed_channel",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .executeTakeFirst();

/** Os projetos que não foram excluídos, arquivados ou não, do mais antigo para o mais novo. */
export const projetosVivos = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("projects")
    .select([
      "id",
      "version",
      "name",
      "description",
      "archived",
      "cover_id",
      "cover_scene",
      "pending_cover_id",
      "created_at",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "is", null)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

/** Vínculos próprios e externos usam o mesmo formato, sem copiar títulos. */
export async function vinculosVivos(contexto: Contexto, projeto?: Id) {
  async function ler(tabela: "project_tasks" | "project_clickup_tasks") {
    const resultado = await sql<{
      task_id: string;
      version: number;
      project_id: string;
      name: string;
      archived: boolean;
    }>`
      SELECT v.task_id, v.version, p.id AS project_id, p.name, p.archived
      FROM ${sql.table(tabela)} AS v
      JOIN projects AS p ON p.owner_id = v.owner_id AND p.id = v.project_id
      WHERE v.owner_id = ${contexto.titular} AND p.deleted_at IS NULL
        ${projeto ? sql`AND p.id = ${projeto}` : sql``}
    `.execute(contexto.banco);
    return resultado.rows;
  }
  const [proprios, externos] = await Promise.all([
    ler("project_tasks"),
    ler("project_clickup_tasks"),
  ]);
  return [...proprios, ...externos];
}

export async function linhasDosVinculos(contexto: Contexto) {
  const banco = tabelas(contexto);
  const selecionar = (tabela: "project_tasks" | "project_clickup_tasks") =>
    banco
      .selectFrom(tabela)
      .select(["task_id", "version", "project_id"])
      .where("owner_id", "=", contexto.titular)
      .execute();
  const [proprios, externos] = await Promise.all([
    selecionar("project_tasks"),
    selecionar("project_clickup_tasks"),
  ]);
  return [...proprios, ...externos];
}

export async function vinculoGuardado(contexto: Contexto, tarefa: Id) {
  const banco = tabelas(contexto);
  const selecionar = (tabela: "project_tasks" | "project_clickup_tasks") =>
    banco
      .selectFrom(tabela)
      .select(["project_id", "version", "changed_at", "changed_channel"])
      .where("owner_id", "=", contexto.titular)
      .where("task_id", "=", tarefa)
      .executeTakeFirst();
  return (await selecionar("project_tasks")) ?? (await selecionar("project_clickup_tasks"));
}
