import { diaCivilDe, instante } from "@app/base/tempo";
import type { Entidade } from "@app/servidor/modulo";
import type { EntradaLeitura, EntradaLivro } from "../contrato.ts";
import { obras, registros, tabelas } from "./tabelas.ts";

export const livro: Entidade = {
  tipo: "obra",
  async ler(contexto, id) {
    const atual = await obras(contexto)
      .where("id", "=", id)
      .select([
        "version",
        "title",
        "author",
        "edition",
        "page_count",
        "changed_at",
        "changed_channel",
      ])
      .executeTakeFirst();
    if (!atual) return null;
    const { version, changed_channel, changed_at, ...campos } = atual;
    return {
      versao: version,
      canal: changed_channel,
      alteradoEm: instante(new Date(changed_at).toISOString()),
      campos,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { initial_page, ...dados } = campos as EntradaLivro;
    const obra = await tabelas(contexto)
      .insertInto("works")
      .values({
        ...dados,
        id,
        owner_id: contexto.titular,
        kind: "book",
        version: versao,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .returning("page_limit")
      .executeTakeFirstOrThrow();
    if (initial_page !== null) {
      const inicial = await tabelas(contexto)
        .insertInto("progress_entries")
        .values({
          owner_id: contexto.titular,
          work_id: id,
          page_limit: obra.page_limit,
          read_on: diaCivilDe(agora, contexto.fuso),
          page: initial_page,
          minutes: null,
          version: 1,
          created_at: agora,
          changed_at: agora,
          changed_channel: canal,
          deleted_at: null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      // O recibo do cadastro reserva a obra. O registro gerado também não pode voltar após o expurgo.
      await contexto.banco
        .insertInto("used_identifiers")
        .values({
          owner_id: contexto.titular,
          entity_type: registroDeLeitura.tipo,
          entity_id: inicial.id,
        })
        .execute();
    }
  },
  async atualizar() {
    throw new Error("Não há edição de obra neste módulo.");
  },
  async remover() {
    throw new Error("Não há exclusão avulsa de obra neste módulo.");
  },
};

export const registroDeLeitura: Entidade = {
  tipo: "registro_de_leitura",
  async ler(contexto, id) {
    const atual = await registros(contexto)
      .where("id", "=", id)
      .select(["version", "page", "minutes", "deleted_at", "changed_at", "changed_channel"])
      .executeTakeFirst();
    if (!atual) return null;
    const { version, changed_channel, changed_at, page, minutes, deleted_at } = atual;
    return {
      versao: version,
      canal: changed_channel,
      alteradoEm: instante(new Date(changed_at).toISOString()),
      campos: { page, minutes, deleted: deleted_at !== null, confirmed_rewind: false },
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { work_id, page, minutes } = campos as EntradaLeitura;
    const { page_limit } = await obras(contexto)
      .where("id", "=", work_id)
      .select("page_limit")
      .executeTakeFirstOrThrow();
    await tabelas(contexto)
      .insertInto("progress_entries")
      .values({
        id,
        page,
        minutes,
        work_id,
        page_limit,
        owner_id: contexto.titular,
        read_on: diaCivilDe(agora, contexto.fuso),
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
        version: versao,
        deleted_at: null,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const { page, minutes, deleted } = campos as {
      page?: number | null;
      minutes?: number | null;
      deleted?: boolean;
    };
    await tabelas(contexto)
      .updateTable("progress_entries")
      .set({
        page,
        minutes,
        ...(deleted === undefined ? {} : { deleted_at: deleted ? agora : null }),
        changed_at: agora,
        changed_channel: canal,
        version: versao,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover() {
    throw new Error("Excluir um registro pela Biblioteca permite desfazer.");
  },
};
