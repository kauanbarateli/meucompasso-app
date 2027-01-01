/** Como o caminho de comandos lê e grava o projeto e o vínculo de uma tarefa. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Campos, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { lerResumosDeTarefas, type ResumoDaTarefa } from "@app/tarefas/servidor";
import { sql } from "kysely";
import { DIAS_PARA_DESFAZER_EXCLUSAO } from "../dominio.ts";
import { cancelarCapaPendente } from "./capa-servidor.ts";
import { projetoGuardado, vinculoGuardado } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

const momento = (quando: Date | string) => instante(new Date(quando).toISOString());

export const projeto: Entidade = {
  tipo: "projeto",
  async ler(contexto, id) {
    const lido = await projetoGuardado(contexto, id);
    if (!lido || lido.deleted_at) return null;
    return {
      versao: lido.version,
      campos: {
        name: lido.name,
        description: lido.description,
        archived: lido.archived,
        cover_scene: lido.cover_scene,
      },
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .insertInto("projects")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        name: campos.name as string,
        description: (campos.description as string | undefined) ?? "",
        archived: false,
        cover_id: null,
        cover_scene: (campos.cover_scene as string | undefined) ?? null,
        pending_cover_id: null,
        deleted_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    if (campos.archived === true) await cancelarCapaPendente(contexto, id);
    await tabelas(contexto)
      .updateTable("projects")
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  // Os vínculos ficam como estão: a leitura os ignora, e desfazer os traz de volta. Quem ligar a
  // tarefa a outro projeto nesse meio tempo troca o vínculo, e desfazer não o toma de volta.
  async remover(contexto, id) {
    await cancelarCapaPendente(contexto, id);
    await tabelas(contexto)
      .updateTable("projects")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .execute();
  },
};

export const projetoParaRestaurar: Entidade = {
  ...projeto,
  async ler(contexto, id) {
    const lido = await projetoGuardado(contexto, id);
    if (!lido) return null;
    const limite = Date.parse(contexto.agora) - DIAS_PARA_DESFAZER_EXCLUSAO * 86_400_000;
    if (lido.deleted_at && new Date(lido.deleted_at).getTime() <= limite) return null;
    return {
      versao: lido.version,
      campos: { deleted: lido.deleted_at !== null },
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("projects")
      .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** O projeto do vínculo, se ele ainda existe. */
async function projetoVivo(contexto: Contexto, id: string | null | undefined) {
  if (!id) return null;
  const lido = await projetoGuardado(contexto, id as Id);
  return lido && !lido.deleted_at ? lido : null;
}

/**
 * O registro tem o identificador da tarefa e existe para toda tarefa visível do titular, ligada ou
 * não. Assim, ligar a mesma tarefa a dois projetos ao mesmo tempo vira conflito no segundo. Tarefa
 * de outra conta e tarefa que não existe respondem do mesmo jeito.
 */
export function criarVinculo(
  lerTarefas: (contexto: Contexto, ids?: readonly Id[]) => Promise<ResumoDaTarefa[]>,
): Entidade {
  return {
    tipo: "projeto_da_tarefa",
    async ler(contexto, tarefa) {
      const [visivel] = await lerTarefas(contexto, [tarefa]);
      if (!visivel) return null;
      const guardado = await vinculoGuardado(contexto, tarefa);
      const atual = await projetoVivo(contexto, guardado?.project_id);
      return {
        versao: guardado?.version ?? 1,
        campos: { project: atual?.id ?? null },
        alteradoEm: momento(guardado?.changed_at ?? contexto.agora),
        canal: guardado?.changed_channel ?? "web",
      };
    },
    async inserir() {
      throw new Error("O vínculo não se cria: ele existe com a tarefa.");
    },
    async atualizar(contexto, tarefa, { versao, campos, agora, canal }) {
      const valores = {
        project_id: campos.project as string | null,
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      };
      const [propria] = await lerResumosDeTarefas(contexto, [tarefa]);
      const tabela = propria ? "project_tasks" : "project_clickup_tasks";
      await tabelas(contexto)
        .insertInto(tabela)
        .values({ owner_id: contexto.titular, task_id: tarefa, ...valores })
        .onConflict((conflito) => conflito.columns(["owner_id", "task_id"]).doUpdateSet(valores))
        .execute();
    },
    async remover() {
      throw new Error("O vínculo não se exclui: desligar é uma edição.");
    },
  };
}

/** Só se liga a um projeto que existe, é do titular e não está arquivado. */
export async function impedimentoDoVinculo(
  contexto: Contexto,
  _tarefa: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  if (campos.project === null) return null;
  const alvo = await projetoVivo(contexto, campos.project as string);
  if (alvo && !alvo.archived) return null;
  return { code: "projeto_indisponivel", message: "Este projeto não está disponível." };
}
