import { type Instante, instante } from "@app/base/tempo";
import type { Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { Situacao } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

/** A data da conclusão acompanha a situação. Concluir de novo não troca a primeira. */
function conclusao(status: unknown, agora: Instante) {
  if (status === undefined) return {};
  return {
    completed_at:
      (status as Situacao) === "done" ? sql<Date>`coalesce(completed_at, ${agora})` : null,
  };
}

/** Como o caminho de comandos lê e grava uma tarefa. */
export const tarefa: Entidade = {
  tipo: "tarefa",
  async ler(contexto, id) {
    const linha = await tabelas(contexto)
      .selectFrom("tasks")
      .select([
        "version",
        "title",
        "description",
        sql<string | null>`due_on::text`.as("due_on"),
        "status",
        "changed_at",
        "changed_channel",
      ])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    const { version, changed_at, changed_channel, ...campos } = linha;
    return {
      versao: version,
      campos,
      alteradoEm: instante(new Date(changed_at).toISOString()),
      canal: changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .insertInto("tasks")
      .values({
        ...(campos as { title: string; description: string; due_on: string | null }),
        owner_id: contexto.titular,
        id,
        version: versao,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .updateTable("tasks")
      .set({
        ...campos,
        ...conclusao(campos.status, agora),
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover(contexto, id) {
    await tabelas(contexto)
      .deleteFrom("tasks")
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};
