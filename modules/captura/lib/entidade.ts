import { instante } from "@app/base/tempo";
import type { Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { capturasDoTitular, tabelas } from "./tabelas.ts";

export const PRAZO_DAS_EXCLUIDAS = 30;

export const captura: Entidade = {
  tipo: "captura",
  async ler(contexto, id) {
    const linha = await capturasDoTitular(contexto)
      .select([
        "version",
        "content",
        "archived",
        "destination_type",
        "destination_id",
        "changed_at",
        "changed_channel",
      ])
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (!linha) return null;
    const { version, content, changed_at, changed_channel, ...campos } = linha;
    return {
      versao: version,
      // `destination_fields` não se guarda: quem converte sempre o manda como quem nada viu.
      campos: { ...campos, text: content, destination_fields: null },
      alteradoEm: instante(new Date(changed_at).toISOString()),
      canal: changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .insertInto("captures")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        content: campos.text as string,
        destination_type: null,
        destination_id: null,
        converted_at: null,
        deleted_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const { text, archived, destination_type, destination_id } = campos as {
      text?: string;
      archived?: boolean;
      destination_type?: string | null;
      destination_id?: string | null;
    };
    await tabelas(contexto)
      .updateTable("captures")
      .set({
        content: text,
        archived,
        ...(destination_id !== undefined && {
          destination_type,
          destination_id,
          converted_at: destination_id === null ? null : agora,
        }),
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
      .updateTable("captures")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** Para o desfazer da exclusão: enxerga a excluída recente e a já restaurada. */
export const capturaParaRestaurar: Entidade = {
  ...captura,
  async ler(contexto, id) {
    const limite = new Date(
      Date.parse(contexto.agora) - PRAZO_DAS_EXCLUIDAS * 24 * 60 * 60 * 1000,
    ).toISOString();
    const linha = await capturasDoTitular(contexto)
      .select(["version", "deleted_at", "changed_at", "changed_channel"])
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
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("captures")
      .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};
