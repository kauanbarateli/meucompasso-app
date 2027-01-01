import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  apagarObjetosPrivados,
  type ComandoComImpedimento,
  type Contexto,
  type Entidade,
  type Transacao,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { mudancaDaCapa } from "../contrato.ts";
import { projetoGuardado } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

export const FINALIDADE_DA_CAPA = "capa_projeto";

/** A mesma leitura protege a finalização e cada endereço de leitura. */
export async function entradaDaCapa(banco: Transacao, titular: Id, objeto: Id) {
  const { rows } = await sql<{ deleted_at: Date | null; archived: boolean }>`
    SELECT deleted_at, archived FROM projects WHERE owner_id = ${titular}
      AND (cover_id = ${objeto} OR pending_cover_id = ${objeto}) LIMIT 1
  `.execute(banco);
  const projeto = rows[0];
  return projeto && !projeto.deleted_at ? { nome: "capa.png", cancelada: projeto.archived } : null;
}

/** Retira a pendência antes de descartar o objeto, para a conclusão tardia não publicá-lo. */
export async function cancelarCapaPendente(contexto: Contexto, id: Id) {
  const atual = await projetoGuardado(contexto, id);
  if (!atual?.pending_cover_id) return;
  await tabelas(contexto)
    .updateTable("projects")
    .set({ pending_cover_id: null })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .execute();
  await apagarObjetosPrivados(contexto, [atual.pending_cover_id], FINALIDADE_DA_CAPA);
}

const entidade: Entidade = {
  tipo: "projeto",
  async ler(contexto, id) {
    const projeto = await projetoGuardado(contexto, id);
    if (!projeto || projeto.deleted_at) return null;
    return {
      versao: projeto.version,
      campos: { cover_id: projeto.cover_id, pending_cover_id: projeto.pending_cover_id },
      alteradoEm: instante(new Date(projeto.changed_at).toISOString()),
      canal: projeto.changed_channel,
    };
  },
  async inserir() {
    throw new Error("A capa pertence a um projeto existente.");
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const anterior = await projetoGuardado(contexto, id);
    if (!anterior) throw new Error("Projeto indisponível.");
    const proximaCapa = Object.hasOwn(campos, "cover_id")
      ? (campos.cover_id as string | null)
      : anterior.cover_id;
    const proximaPendencia = Object.hasOwn(campos, "pending_cover_id")
      ? (campos.pending_cover_id as string | null)
      : anterior.pending_cover_id;
    await tabelas(contexto)
      .updateTable("projects")
      .set({
        cover_id: proximaCapa,
        // Uma reserva, falha ou remoção da foto guardada não desfaz a gravura.
        ...(proximaCapa && proximaCapa !== anterior.cover_id && { cover_scene: null }),
        pending_cover_id: proximaPendencia,
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    const antigas = [anterior.cover_id, anterior.pending_cover_id].filter(
      (chave): chave is string =>
        chave !== null && chave !== proximaCapa && chave !== proximaPendencia,
    );
    await apagarObjetosPrivados(contexto, antigas, FINALIDADE_DA_CAPA);
  },
  async remover() {
    throw new Error("Use o comando de exclusão do projeto.");
  },
};

export const alterarCapaDoProjeto: ComandoComImpedimento = {
  operacao: "editar",
  soNoAplicativo: true,
  entidade,
  campos: mudancaDaCapa,
  sigilosos: ["cover_id", "pending_cover_id"],
  jaCumprido(atual, campos) {
    return Object.entries(campos).every(([nome, valor]) => atual.campos[nome] === valor);
  },
  async impedimento(contexto, id, campos) {
    const projeto = await projetoGuardado(contexto, id);
    const recusa = { code: "capa_indisponivel", message: "Esta imagem ainda não está disponível." };
    if (!projeto || projeto.archived || projeto.deleted_at) return recusa;
    if (
      Object.hasOwn(campos, "pending_cover_id") &&
      campos.pending_cover_id !== null &&
      campos.pending_cover_id !== projeto.pending_cover_id
    ) {
      const objeto = campos.pending_cover_id as string;
      const { rows } = await sql`SELECT o.id FROM stored_objects o
        WHERE o.owner_id = ${contexto.titular} AND o.id = ${objeto} AND o.purpose = ${FINALIDADE_DA_CAPA}
          AND o.current_version_id IS NULL
          AND EXISTS (SELECT 1 FROM stored_versions v WHERE v.owner_id = o.owner_id AND v.object_id = o.id AND v.status = 'pending')
          AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.owner_id = o.owner_id AND p.id <> ${id}
            AND (p.cover_id = o.id OR p.pending_cover_id = o.id))`.execute(contexto.banco);
      if (!rows.length) return recusa;
    }
    if (Object.hasOwn(campos, "cover_id")) {
      const alvo = campos.cover_id as string | null;
      if (alvo !== null && alvo !== projeto.cover_id) {
        if (alvo !== projeto.pending_cover_id || campos.pending_cover_id !== null) return recusa;
        const { rows } =
          await sql`SELECT id FROM stored_objects WHERE owner_id = ${contexto.titular}
          AND id = ${alvo} AND purpose = ${FINALIDADE_DA_CAPA} AND current_version_id IS NOT NULL`.execute(
            contexto.banco,
          );
        if (!rows.length) return recusa;
      }
      if (alvo === null && projeto.pending_cover_id && campos.pending_cover_id !== null)
        return recusa;
    }
    return null;
  },
};
