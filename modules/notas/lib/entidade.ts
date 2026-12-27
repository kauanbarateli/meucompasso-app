import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { lerDocumento, primeiraLinha } from "../dominio.ts";
import { apagarVersoes } from "./saida-de-versoes.ts";
import { cadernosDoTitular, notasDoTitular, tabelas } from "./tabelas.ts";

export const PRAZO_DAS_EXCLUIDAS = 30;

const quando = (valor: Date | string) => instante(new Date(valor).toISOString());

export async function cadernoExiste(contexto: Contexto, id: Id): Promise<boolean> {
  const linha = await cadernosDoTitular(contexto)
    .select("id")
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return linha !== undefined;
}

/** A primeira linha é derivada do documento, para a lista não ler o documento de cada nota. */
function linhaDe(conteudo: string) {
  const lido = lerDocumento(conteudo);
  return "documento" in lido ? primeiraLinha(lido.documento) : "";
}

export const nota: Entidade = {
  tipo: "nota",
  async ler(contexto, id) {
    const linha = await notasDoTitular(contexto)
      .select([
        "version",
        "title",
        "content",
        "notebook_id",
        "archived",
        "changed_at",
        "changed_channel",
      ])
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (!linha) return null;
    const { version, changed_at, changed_channel, ...campos } = linha;
    return {
      versao: version,
      campos,
      alteradoEm: quando(changed_at),
      canal: changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { title, content, notebook_id } = campos as {
      title: string;
      content: string;
      notebook_id: Id | null;
    };
    // O caderno pode ter sido excluído em outro aparelho, ou nunca ter sido deste titular: a
    // nota vai para Notas rápidas, e o texto não se perde.
    const caderno =
      notebook_id && (await cadernoExiste(contexto, notebook_id)) ? notebook_id : null;
    await tabelas(contexto)
      .insertInto("notes")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        notebook_id: caderno,
        title,
        content,
        first_line: linhaDe(content),
        deleted_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const { title, content, notebook_id, archived } = campos as {
      title?: string;
      content?: string;
      notebook_id?: string | null;
      archived?: boolean;
    };
    await tabelas(contexto)
      .updateTable("notes")
      .set({
        title,
        ...(content !== undefined && { content, first_line: linhaDe(content) }),
        notebook_id,
        archived,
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
      .updateTable("notes")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** Desfazer a criação apaga de vez: a nota que nunca foi usada não vai para Excluídas. */
export const notaRecemCriada: Entidade = {
  ...nota,
  async remover(contexto, id) {
    // Sem cascata no banco: o que espera escolha sai antes da nota.
    await apagarVersoes(contexto, { notas: [id] });
    await tabelas(contexto)
      .deleteFrom("notes")
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** Para o Restaurar: enxerga a excluída recente e a já restaurada. */
export const notaParaRestaurar: Entidade = {
  ...nota,
  async ler(contexto, id) {
    const limite = new Date(
      Date.parse(contexto.agora) - PRAZO_DAS_EXCLUIDAS * 24 * 60 * 60 * 1000,
    ).toISOString();
    const linha = await notasDoTitular(contexto)
      .select(["version", "deleted_at", "changed_at", "changed_channel"])
      .where("id", "=", id)
      .where((e) => e.or([e("deleted_at", "is", null), e("deleted_at", ">", limite)]))
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { deleted: linha.deleted_at !== null },
      alteradoEm: quando(linha.changed_at),
      canal: linha.changed_channel,
    };
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("notes")
      .set((e) => ({
        deleted_at: null,
        // Sem o caderno de antes, volta para Notas rápidas.
        notebook_id: e
          .selectFrom("notebooks")
          .select("notebooks.id")
          .whereRef("notebooks.owner_id", "=", "notes.owner_id")
          .whereRef("notebooks.id", "=", "notes.notebook_id")
          .where("notebooks.deleted_at", "is", null),
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      }))
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

export const caderno: Entidade = {
  tipo: "caderno",
  async ler(contexto, id) {
    const linha = await cadernosDoTitular(contexto)
      .select(["version", "name", "changed_at", "changed_channel"])
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { name: linha.name },
      alteradoEm: quando(linha.changed_at),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .insertInto("notebooks")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        name: campos.name as string,
        deleted_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .updateTable("notebooks")
      .set({
        name: campos.name as string,
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  // O caderno não tem exclusão sem dizer para onde vão as notas: é `excluirCaderno`.
  async remover() {
    throw new Error("Caderno se exclui com o destino das notas.");
  },
};

/** A exclusão leva o destino das notas, e um comando de exclusão não leva campos. */
export const cadernoParaExcluir: Entidade = {
  ...caderno,
  async ler(contexto, id) {
    const linha = await cadernosDoTitular(contexto)
      .select(["version", "deleted_at", "changed_at", "changed_channel"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { deleted: linha.deleted_at !== null },
      alteradoEm: quando(linha.changed_at),
      canal: linha.changed_channel,
    };
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const destino = campos.notes_to as string;
    const notas = tabelas(contexto)
      .updateTable("notes")
      .where("owner_id", "=", contexto.titular)
      .where("notebook_id", "=", id);
    // Mudar de caderno não muda o texto: a versão fica, e quem está escrevendo continua
    // salvando. Ir para Excluídas muda.
    if (destino === "trash") {
      await notas
        .set({ deleted_at: agora, version: sql<number>`version + 1` })
        .where("deleted_at", "is", null)
        .execute();
    } else {
      await notas.set({ notebook_id: destino === "quick" ? null : destino }).execute();
    }
    await tabelas(contexto)
      .updateTable("notebooks")
      .set({ deleted_at: agora, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};
