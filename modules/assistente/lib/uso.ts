import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Contexto, DadosDaConta } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { Fonte } from "../dominio.ts";
import { chaveDaFonte, reservarNoTeto } from "../dominio.ts";

export const mesDaIa = (contexto: Contexto) => contexto.agora.slice(0, 7);

export async function comprometido({ banco, titular }: Contexto, mes: string): Promise<number> {
  const total = await sql<{ cents: string; falhou: boolean | null }>`
    SELECT COALESCE(SUM(COALESCE(cost_cents, reserved_cents)), 0) AS cents,
           BOOL_OR(cost_cents > reserved_cents) AS falhou
    FROM ai_usage WHERE owner_id = ${titular} AND month = ${mes}
  `.execute(banco);
  const [linha] = total.rows;
  return linha?.falhou ? Number.POSITIVE_INFINITY : Number(linha?.cents ?? 0);
}

export async function travarOrcamento({ banco, titular }: Contexto) {
  await sql`SELECT pg_advisory_xact_lock(hashtext('ai_budget'), hashtext(${titular}))`.execute(
    banco,
  );
}

const corteDaReserva = (contexto: Contexto) =>
  instante(new Date(Date.parse(contexto.agora) - 5 * 60_000).toISOString());

/** A fila apaga só reservas que não chegaram à fronteira de despacho. */
export async function limparReservasAntigas(contexto: Contexto) {
  const { banco, titular } = contexto;
  await travarOrcamento(contexto);
  await banco
    .deleteFrom("ai_usage")
    .where("owner_id", "=", titular)
    .where("dispatched_at", "is", null)
    .where("requested_at", "<=", corteDaReserva(contexto))
    .execute();
}

export async function marcarDespacho(contexto: Contexto, id: Id): Promise<boolean> {
  const { banco, titular, agora } = contexto;
  await travarOrcamento(contexto);
  const linha = await banco
    .updateTable("ai_usage")
    .set((e) => ({ dispatched_at: agora, version: e("version", "+", 1) }))
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .where("dispatched_at", "is", null)
    .where("requested_at", ">", corteDaReserva(contexto))
    .returning("id")
    .executeTakeFirst();
  return linha !== undefined;
}

export async function reservarUso(
  contexto: Contexto,
  id: Id,
  fontes: readonly Fonte[],
  teto: number,
  reserva: number,
) {
  const { banco, titular, agora } = contexto;
  const mes = mesDaIa(contexto);
  await limparReservasAntigas(contexto);
  if (reservarNoTeto(teto, await comprometido(contexto, mes), reserva) !== "reservado") {
    return false;
  }
  await banco
    .insertInto("ai_usage")
    .values({
      owner_id: titular,
      id,
      month: mes,
      requested_at: agora,
      sources: fontes.map(chaveDaFonte),
      reserved_cents: reserva,
    })
    .execute();
  return true;
}

export async function ajustarUso(
  { banco, titular }: Contexto,
  id: Id,
  custo: number,
  tokens: number | null,
) {
  await banco
    .updateTable("ai_usage")
    .set((e) => ({ cost_cents: custo, tokens, version: e("version", "+", 1) }))
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .execute();
}

export async function cancelarReserva({ banco, titular }: Contexto, id: Id) {
  await banco.deleteFrom("ai_usage").where("owner_id", "=", titular).where("id", "=", id).execute();
}

export const dadosDoAssistente: DadosDaConta = {
  leitura: {
    permissoes: {
      titulo: "Permissões de inteligência artificial",
      arquivo: "permissoes-de-ia",
      campos: {
        source_module: { rotulo: "Fonte" },
        connection_id: { rotulo: "Conexão" },
        policy: { rotulo: "Política" },
        enabled: { rotulo: "Permissão ativa" },
        changed_at: { rotulo: "Alterada em", formato: "instante" },
      },
    },
    propostas: {
      titulo: "Ações propostas",
      arquivo: "acoes-propostas",
      campos: {
        origin: {
          rotulo: "Quem propôs",
          valores: { assistente: "Timbro", agente: "Um agente" },
          codigos: ["assistente", "agente"],
        },
        agent_client: {
          rotulo: "Agente",
          valores: { "agente-claude-code": "Claude Code", "agente-codex": "Codex" },
          codigos: ["agente-claude-code", "agente-codex"],
        },
        title: { rotulo: "Ação" },
        destination: { rotulo: "Onde" },
        input: { rotulo: "Pedido" },
        state: {
          rotulo: "Situação",
          valores: {
            pendente: "Pendente",
            confirmada: "Feita",
            recusada: "Recusada",
            cancelada: "Cancelada",
            desfeita: "Desfeita",
          },
          codigos: ["pendente", "confirmada", "recusada", "cancelada", "desfeita"],
        },
        created_at: { rotulo: "Proposta em", formato: "instante" },
        decided_at: { rotulo: "Decidida em", formato: "instante" },
      },
    },
    uso: {
      titulo: "Uso de inteligência artificial",
      arquivo: "uso-de-ia",
      campos: {
        requested_at: { rotulo: "Pedido em", formato: "instante" },
        dispatched_at: { rotulo: "Enviado em", formato: "instante" },
        sources: { rotulo: "Fontes" },
        tokens: { rotulo: "Tokens" },
        reserved_cents: { rotulo: "Reserva em centavos" },
        cost_cents: { rotulo: "Custo em centavos" },
      },
    },
  },
  async exportar({ banco, titular }) {
    const permissoes = await banco
      .selectFrom("ai_permissions")
      .where("owner_id", "=", titular)
      .select(["source_module", "connection_id", "policy", "enabled", "changed_at"])
      .orderBy("id")
      .execute();
    const uso = await banco
      .selectFrom("ai_usage")
      .where("owner_id", "=", titular)
      .select([
        "requested_at",
        "dispatched_at",
        "sources",
        "tokens",
        "reserved_cents",
        "cost_cents",
      ])
      .orderBy("id")
      .execute();
    const { rows: propostas } = await sql<Record<string, unknown>>`
      SELECT origin, agent_client, title, destination, input::text AS input, state, created_at,
        decided_at
      FROM assistant_proposals WHERE owner_id = ${titular} ORDER BY created_at, id`.execute(banco);
    return { permissoes, propostas, uso };
  },
  async excluirDoTitular(contexto) {
    const { banco, titular } = contexto;
    await travarOrcamento(contexto);
    await banco.deleteFrom("ai_usage").where("owner_id", "=", titular).execute();
    await banco.deleteFrom("ai_permissions").where("owner_id", "=", titular).execute();
    await sql`DELETE FROM assistant_proposals WHERE owner_id = ${titular}`.execute(banco);
  },
};
