/** Como o caminho de comandos lê e grava o orçamento do mês, as metas e os aportes (MC19-02). */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, instante } from "@app/base/tempo";
import type { Campos, Canal, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { DIAS_PARA_DESFAZER_EXCLUSAO, type Limites } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

const momento = (valor: Date | string) => instante(new Date(valor).toISOString());

export async function orcamentosDosMeses(contexto: Contexto, meses: readonly string[]) {
  return tabelas(contexto)
    .selectFrom("budgets")
    .select(["id", "version", "month", "limits"])
    .where("owner_id", "=", contexto.titular)
    .where("month", "in", [...meses])
    .execute();
}

export const orcamento: Entidade = {
  tipo: "orcamento",
  async ler(contexto, id) {
    const lido = await tabelas(contexto)
      .selectFrom("budgets")
      .select(["version", "month", "limits", "changed_at", "changed_channel"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { month: lido.month, limits: lido.limits },
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { month, limits } = campos as { month: string; limits: Limites };
    await tabelas(contexto)
      .insertInto("budgets")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        month,
        limits,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .updateTable("budgets")
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover() {
    throw new Error("O orçamento não se exclui: ficam os limites vazios.");
  },
};

/** Um orçamento por mês: outro aparelho pode ter criado o deste. */
export async function impedimentoDoOrcamentoNovo(
  contexto: Contexto,
  _id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const [existe] = await orcamentosDosMeses(contexto, [campos.month as string]);
  return existe
    ? {
        code: "orcamento_do_mes_ja_existe",
        message: "Este mês já ganhou limites. Feche, confira e salve de novo.",
      }
    : null;
}

interface Lida {
  version: number;
  changed_at: Date | string;
  changed_channel: Canal;
  deleted_at: Date | string | null;
}

/** Excluída há menos de 30 dias, ainda volta. */
function paraRestaurar(contexto: Contexto, lida: Lida | undefined) {
  if (!lida) return null;
  const limite = Date.parse(contexto.agora) - DIAS_PARA_DESFAZER_EXCLUSAO * 86_400_000;
  if (lida.deleted_at && new Date(lida.deleted_at).getTime() <= limite) return null;
  return {
    versao: lida.version,
    campos: { deleted: lida.deleted_at !== null },
    alteradoEm: momento(lida.changed_at),
    canal: lida.changed_channel,
  };
}

const metaGuardada = (contexto: Contexto, id: Id) =>
  tabelas(contexto)
    .selectFrom("savings_goals")
    .select([
      "version",
      "name",
      "target_cents",
      sql<string>`due_on::text`.as("due_on"),
      "changed_at",
      "changed_channel",
      "deleted_at",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .executeTakeFirst();

export const meta: Entidade = {
  tipo: "meta_de_economia",
  async ler(contexto, id) {
    const lida = await metaGuardada(contexto, id);
    if (!lida || lida.deleted_at) return null;
    return {
      versao: lida.version,
      campos: { name: lida.name, target_cents: lida.target_cents, due_on: lida.due_on },
      alteradoEm: momento(lida.changed_at),
      canal: lida.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const nova = campos as { name: string; target_cents: number; due_on: string };
    await tabelas(contexto)
      .insertInto("savings_goals")
      .values({
        ...nova,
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
      .updateTable("savings_goals")
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover(contexto, id) {
    await tabelas(contexto)
      .updateTable("savings_goals")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .execute();
  },
};

export const metaParaRestaurar: Entidade = {
  ...meta,
  async ler(contexto, id) {
    return paraRestaurar(contexto, await metaGuardada(contexto, id));
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("savings_goals")
      .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

const aporteGuardado = (contexto: Contexto, id: Id) =>
  tabelas(contexto)
    .selectFrom("goal_contributions")
    .select([
      "version",
      "goal_id",
      "amount_cents",
      sql<string>`contributed_on::text`.as("contributed_on"),
      "changed_at",
      "changed_channel",
      "deleted_at",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .executeTakeFirst();

export const aporte: Entidade = {
  tipo: "aporte",
  async ler(contexto, id) {
    const lido = await aporteGuardado(contexto, id);
    if (!lido || lido.deleted_at) return null;
    const { goal_id, amount_cents, contributed_on } = lido;
    return {
      versao: lido.version,
      campos: { goal_id, amount_cents, contributed_on },
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const novo = campos as { goal_id: string; amount_cents: number; contributed_on: string };
    await tabelas(contexto)
      .insertInto("goal_contributions")
      .values({
        ...novo,
        owner_id: contexto.titular,
        id,
        version: versao,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar() {
    throw new Error("Aporte não se edita: exclui-se e registra-se de novo.");
  },
  async remover(contexto, id) {
    await tabelas(contexto)
      .updateTable("goal_contributions")
      .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .execute();
  },
};

export const aporteParaRestaurar: Entidade = {
  ...aporte,
  async ler(contexto, id) {
    return paraRestaurar(contexto, await aporteGuardado(contexto, id));
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("goal_contributions")
      .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** A meta citada tem de existir, o dia já ter chegado. */
export async function impedimentoDoAporte(
  contexto: Contexto,
  _id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const lida = await metaGuardada(contexto, campos.goal_id as Id);
  if (!lida || lida.deleted_at) {
    return { code: "meta_indisponivel", message: "Esta meta não está disponível." };
  }
  if ((campos.contributed_on as DiaCivil) > diaCivilDe(contexto.agora, contexto.fuso)) {
    return { code: "aporte_no_futuro", message: "A data do aporte não pode ser no futuro." };
  }
  return null;
}
