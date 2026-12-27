/** As linhas de projetos e vínculos do titular. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { tabelas } from "./tabelas.ts";

export const projetoGuardado = (contexto: Contexto, id: Id) =>
  tabelas(contexto)
    .selectFrom("projects")
    .select([
      "id",
      "version",
      "name",
      "archived",
      "cover_id",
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
    .select(["id", "version", "name", "archived", "cover_id", "pending_cover_id", "created_at"])
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "is", null)
    .orderBy("created_at")
    .orderBy("id")
    .execute();

/** Todos os vínculos com projeto não excluído. Uma leitura só, qualquer que seja a quantidade. */
export const vinculosVivos = (contexto: Contexto, projeto?: Id) => {
  let consulta = tabelas(contexto)
    .selectFrom("project_tasks as v")
    .innerJoin("projects as p", (join) =>
      join.onRef("p.owner_id", "=", "v.owner_id").onRef("p.id", "=", "v.project_id"),
    )
    .select(["v.task_id", "v.version", "p.id as project_id", "p.name", "p.archived"])
    .where("v.owner_id", "=", contexto.titular)
    .where("p.deleted_at", "is", null);
  if (projeto) consulta = consulta.where("p.id", "=", projeto);
  return consulta.execute();
};

/** Todas as linhas guardadas, ligadas ou não, para saber a versão de cada uma. */
export const linhasDosVinculos = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("project_tasks")
    .select(["task_id", "version", "project_id"])
    .where("owner_id", "=", contexto.titular)
    .execute();

export const vinculoGuardado = (contexto: Contexto, tarefa: Id) =>
  tabelas(contexto)
    .selectFrom("project_tasks")
    .select(["project_id", "version", "changed_at", "changed_channel"])
    .where("owner_id", "=", contexto.titular)
    .where("task_id", "=", tarefa)
    .executeTakeFirst();
