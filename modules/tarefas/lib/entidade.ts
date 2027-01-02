import { type Instante, instante } from "@app/base/tempo";
import type { Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { ajusteDaHora, conclusaoDaTarefa, limiteDasExcluidas, type Situacao } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

function conclusao(status: unknown, agora: Instante) {
  if (status === undefined) return {};
  const marca = conclusaoDaTarefa(null, status as Situacao, agora);
  return { completed_at: marca && sql<Date>`coalesce(completed_at, ${marca})` };
}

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
        sql<string | null>`to_char(due_time, 'HH24:MI')`.as("due_time"),
        "status",
        "changed_at",
        "changed_channel",
      ])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("deleted_at", "is", null)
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
        ...(campos as {
          title: string;
          description: string;
          due_on: string | null;
          due_time?: string | null;
        }),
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
        ...ajusteDaHora(campos),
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
      .updateTable("tasks")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .execute();
  },
};

/** Para o desfazer, enxerga tanto a excluída recente quanto a já restaurada. */
export const tarefaParaRestaurar: Entidade = {
  ...tarefa,
  async ler(contexto, id) {
    const limite = limiteDasExcluidas(contexto.agora);
    const linha = await tabelas(contexto)
      .selectFrom("tasks")
      .select(["version", "deleted_at", "changed_at", "changed_channel"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where((e) => e.or([e("deleted_at", "is", null), e("deleted_at", ">", limite)]))
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { deleted: linha.deleted_at !== null },
      alteradoEm: instante(new Date(linha.changed_at).toISOString()),
      canal: linha.changed_channel,
    };
  },
  async atualizar(contexto, id, { versao, agora, canal, campos }) {
    const { deleted: _deleted, ...edicao } = campos;
    await tabelas(contexto)
      .updateTable("tasks")
      .set({
        ...edicao,
        deleted_at: null,
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};
