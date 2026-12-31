import { diaCivilDe, instante } from "@app/base/tempo";
import type { Canal, Contexto, Entidade } from "@app/servidor/modulo";
import type {
  AlteracaoDeObra,
  EntradaAssistido,
  EntradaFilme,
  EntradaLeitura,
  EntradaLivro,
  EntradaSerie,
} from "../contrato.ts";
import { soltarFoto } from "./foto-servidor.ts";
import { acompanharAObra } from "./notas.ts";
import { tabelas, todasAsObras, todosOsRegistros } from "./tabelas.ts";

type Inicio = Parameters<Entidade["inserir"]>[2];

/** O registro que nasce com a obra: onde a pessoa já estava. */
async function registroInicial(
  contexto: Contexto,
  obra: { id: string; page_limit: number; kind: "book" | "series" | "film" },
  medidas: {
    page?: number | null;
    season?: number | null;
    episode?: number | null;
    film_minute?: number | null;
  },
  { agora, canal }: { agora: Inicio["agora"]; canal: Canal },
) {
  const inicial = await tabelas(contexto)
    .insertInto("progress_entries")
    .values({
      owner_id: contexto.titular,
      work_id: obra.id,
      work_kind: obra.kind,
      page_limit: obra.page_limit,
      read_on: diaCivilDe(agora, contexto.fuso),
      page: medidas.page ?? null,
      season: medidas.season ?? null,
      episode: medidas.episode ?? null,
      film_minute: medidas.film_minute ?? null,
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
      entity_type: obra.kind === "book" ? registroDeLeitura.tipo : registroAssistido.tipo,
      entity_id: inicial.id,
    })
    .execute();
}

/** A obra, de qualquer tipo. O comando que só serve a um tipo confere no impedimento. */
export const livro: Entidade = {
  tipo: "obra",
  async ler(contexto, id) {
    const atual = await todasAsObras(contexto)
      .where("id", "=", id)
      .select([
        "version",
        "title",
        "author",
        "edition",
        "page_count",
        "release_year",
        "season_episodes",
        "duration_minutes",
        "status",
        "cover_id",
        "deleted_at",
        "changed_at",
        "changed_channel",
      ])
      .executeTakeFirst();
    if (!atual) return null;
    const { version, changed_channel, changed_at, deleted_at, ...campos } = atual;
    return {
      versao: version,
      canal: changed_channel,
      alteradoEm: instante(new Date(changed_at).toISOString()),
      campos: { ...campos, deleted: deleted_at !== null },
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
      await registroInicial(
        contexto,
        { id, kind: "book", page_limit: obra.page_limit },
        { page: initial_page },
        { agora, canal },
      );
    }
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const { status, deleted, ...dados } = campos as AlteracaoDeObra & { deleted?: boolean };
    if (dados.cover_id !== undefined || deleted) await soltarFoto(contexto, id, deleted === true);
    await tabelas(contexto)
      .updateTable("works")
      .set({
        ...dados,
        ...(status === undefined ? {} : { status, status_at: agora }),
        ...(deleted === undefined ? {} : { deleted_at: deleted ? agora : null }),
        // Livro excluído não deixa leitura em andamento para trás.
        ...(deleted ? { reading_session: null } : {}),
        changed_at: agora,
        changed_channel: canal,
        version: versao,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    // Excluir a obra solta as notas dela, sem tocar em nenhuma; desfazer as devolve.
    if (deleted !== undefined) await acompanharAObra(contexto, id, deleted);
  },
  async remover() {
    throw new Error("Excluir uma obra pela Biblioteca permite desfazer.");
  },
};

export const serie: Entidade = {
  ...livro,
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { season, episode, ...dados } = campos as EntradaSerie;
    const obra = await tabelas(contexto)
      .insertInto("works")
      .values({
        ...dados,
        id,
        owner_id: contexto.titular,
        kind: "series",
        author: null,
        edition: null,
        page_count: null,
        version: versao,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .returning("page_limit")
      .executeTakeFirstOrThrow();
    // Quem ainda não começou fica sem registro, e a série fica em "Quero ver".
    if (season > 1 || episode > 0) {
      await registroInicial(
        contexto,
        { id, kind: "series", page_limit: obra.page_limit },
        { season, episode },
        { agora, canal },
      );
    }
  },
};

export const filme: Entidade = {
  ...livro,
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { initial_minute, ...dados } = campos as EntradaFilme;
    const obra = await tabelas(contexto)
      .insertInto("works")
      .values({
        ...dados,
        id,
        owner_id: contexto.titular,
        kind: "film",
        author: null,
        edition: null,
        page_count: null,
        version: versao,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .returning("page_limit")
      .executeTakeFirstOrThrow();
    if (initial_minute !== null && initial_minute > 0) {
      await registroInicial(
        contexto,
        { id, kind: "film", page_limit: obra.page_limit },
        { film_minute: initial_minute },
        { agora, canal },
      );
    }
  },
};

/** Um episódio marcado ou um minuto anotado. A posição é sempre a do último registro. */
export const registroAssistido: Entidade = {
  tipo: "registro_assistido",
  async ler(contexto, id) {
    const atual = await todosOsRegistros(contexto)
      .where("id", "=", id)
      .select(["version", "deleted_at", "changed_at", "changed_channel"])
      .executeTakeFirst();
    if (!atual) return null;
    return {
      versao: atual.version,
      canal: atual.changed_channel,
      alteradoEm: instante(new Date(atual.changed_at).toISOString()),
      campos: { deleted: atual.deleted_at !== null },
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { work_id, season, episode, minute } = campos as EntradaAssistido;
    const { page_limit, kind } = await todasAsObras(contexto)
      .where("id", "=", work_id)
      .select(["page_limit", "kind"])
      .executeTakeFirstOrThrow();
    await tabelas(contexto)
      .insertInto("progress_entries")
      .values({
        id,
        work_id,
        work_kind: kind,
        page_limit,
        season,
        episode,
        film_minute: minute,
        page: null,
        minutes: null,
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
    const { deleted } = campos as { deleted: boolean };
    await tabelas(contexto)
      .updateTable("progress_entries")
      .set({
        deleted_at: deleted ? agora : null,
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

export const registroDeLeitura: Entidade = {
  tipo: "registro_de_leitura",
  async ler(contexto, id) {
    // Sem filtrar o tipo: um identificador já usado em série ou filme não vale para leitura.
    const atual = await todosOsRegistros(contexto)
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
    const { page_limit } = await todasAsObras(contexto)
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
