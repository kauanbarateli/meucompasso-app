import { type Id, identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  anotarNoDiario,
  type Contexto,
  type DadosDaConta,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { ESTADOS_DA_PROPOSTA } from "../contrato.ts";
import type { Fonte } from "../dominio.ts";
import { chaveDaFonte, reservarNoTeto } from "../dominio.ts";
import type { Regras } from "./regras.ts";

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

/** A expiração também remove o pedido das propostas na mesma transação. */
export async function limparConversas(
  contexto: Contexto,
  apagarPropostasDaConversa: (contexto: Contexto, conversa: Id) => Promise<void>,
) {
  const corte = instante(
    new Date(Date.parse(contexto.agora) - 90 * 24 * 60 * 60_000).toISOString(),
  );
  await travarContadorDeMudancas(contexto);
  const interrompidas = await sql<{ id: string; version: number }>`
    UPDATE assistant_conversations SET state = 'indisponivel', version = version + 1,
      changed_at = ${contexto.agora}, changed_channel = 'assistente'
    WHERE owner_id = ${contexto.titular} AND state = 'preparando'
      AND created_at < ${contexto.agora}::timestamptz - interval '120 seconds'
    RETURNING id, version`.execute(contexto.banco);
  await anotarNoDiario(
    contexto,
    interrompidas.rows.map(({ id, version }) => ({
      tipo: "conversaDoAssistente",
      id: identificador(id),
      versao: version,
    })),
  );
  const { rows } = await sql<{ id: string; version: number }>`
    SELECT id, version FROM assistant_conversations
    WHERE owner_id = ${contexto.titular} AND created_at < ${corte}
    ORDER BY created_at, id FOR UPDATE`.execute(contexto.banco);
  for (const linha of rows) {
    const id = identificador(linha.id);
    await apagarPropostasDaConversa(contexto, id);
    await sql`DELETE FROM assistant_conversations WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(
      contexto.banco,
    );
  }
  await anotarNoDiario(
    contexto,
    rows.map(({ id, version }) => ({
      tipo: "conversaDoAssistente",
      id: identificador(id),
      versao: version + 1,
    })),
  );
}

/** `nomear` lê na fonte o título de cada item de regra, que o histórico não guarda. */
export const dadosDoAssistente = (nomear: Regras["nomear"]): DadosDaConta => ({
  leitura: {
    conversas: {
      titulo: "Conversas com o assistente",
      arquivo: "conversas-do-assistente",
      campos: {
        question: { rotulo: "Pergunta" },
        response: { rotulo: "Resposta e fontes" },
        read_transcripts: { rotulo: "Transcrições consultadas" },
        created_at: { rotulo: "Perguntada em", formato: "instante" },
      },
    },
    retiradas: {
      titulo: "Conversas apagadas",
      arquivo: "conversas-apagadas",
      campos: {
        conversation_id: { rotulo: "Identificador da conversa" },
        withdrawn_at: { rotulo: "Apagada em", formato: "instante" },
        recorded_at: { rotulo: "Anotada para recuperação em", formato: "instante" },
      },
    },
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
            enviando: "Enviando ao serviço",
            confirmada: "Feita",
            nao_feita: "Não foi feita",
            a_conferir: "A conferir no serviço",
            recusada: "Recusada",
            cancelada: "Cancelada",
            desfeita: "Desfeita",
          },
          codigos: [...ESTADOS_DA_PROPOSTA],
        },
        created_at: { rotulo: "Proposta em", formato: "instante" },
        decided_at: { rotulo: "Decidida em", formato: "instante" },
      },
    },
    regras: {
      titulo: "Regras pessoais",
      arquivo: "regras-pessoais",
      campos: {
        model: { rotulo: "Modelo" },
        scope: { rotulo: "O que acompanha" },
        status: { rotulo: "Situação" },
        created_at: { rotulo: "Criada em", formato: "instante" },
      },
    },
    execucoes: {
      titulo: "Execuções das regras pessoais",
      arquivo: "execucoes-das-regras",
      campos: {
        rule_id: { rotulo: "Identificador da regra" },
        source_id: { rotulo: "Identificador da origem" },
        reason: { rotulo: "Motivo de não ter rodado" },
        created_at: { rotulo: "Em", formato: "instante" },
        undone_at: { rotulo: "Desfeita em", formato: "instante" },
      },
    },
    itens: {
      titulo: "O que as regras pessoais criaram",
      arquivo: "itens-das-regras",
      campos: {
        run_id: { rotulo: "Identificador da execução" },
        title: { rotulo: "Título" },
        record_id: { rotulo: "Registro criado" },
        status: { rotulo: "Situação" },
        created_at: { rotulo: "Em", formato: "instante" },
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
  async exportar(contexto) {
    const { banco, titular, agora } = contexto;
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
    const conversas =
      await sql`SELECT question, response, read_transcripts, created_at FROM assistant_conversations WHERE owner_id = ${titular}
          AND created_at >= ${agora}::timestamptz - interval '90 days' ORDER BY created_at, id`.execute(
        banco,
      );
    const { rows: retiradas } = await sql`
      SELECT conversation_id, withdrawn_at, recorded_at FROM assistant_conversation_withdrawals
      WHERE owner_id = ${titular} ORDER BY conversation_id`.execute(banco);
    const { rows: propostas } = await sql<Record<string, unknown>>`
      SELECT origin, agent_client, title, destination, input::text AS input, state, created_at,
        decided_at
      FROM assistant_proposals WHERE owner_id = ${titular} ORDER BY created_at, id`.execute(banco);
    const { rows: regras } = await sql<Record<string, unknown>>`
      SELECT model, scope::text AS scope, status, created_at FROM personal_rules
      WHERE owner_id = ${titular} ORDER BY created_at, id`.execute(banco);
    const { rows: execucoes } = await sql<Record<string, unknown>>`
      SELECT id, rule_id, source_id, reason, created_at, undone_at FROM personal_rule_runs
      WHERE owner_id = ${titular} ORDER BY created_at, id`.execute(banco);
    const { rows: guardados } = await sql<{ model: string; key: Id } & Record<string, unknown>>`
      SELECT r.model, i.key, i.run_id, i.record_id, i.status, i.created_at
      FROM personal_rule_items i
      JOIN personal_rules r ON r.owner_id = i.owner_id AND r.id = i.rule_id
      WHERE i.owner_id = ${titular} ORDER BY i.created_at, i.id`.execute(banco);
    const nomeDe = await nomear(contexto, guardados);
    const itens = guardados.map(({ model: _, key, ...item }) => ({ ...item, title: nomeDe(key) }));
    return {
      permissoes,
      propostas,
      regras,
      execucoes,
      itens,
      uso,
      conversas: conversas.rows,
      retiradas,
    };
  },
  async excluirDoTitular(contexto) {
    const { banco, titular } = contexto;
    await travarOrcamento(contexto);
    await sql`DELETE FROM assistant_conversation_withdrawals WHERE owner_id = ${titular}`.execute(
      banco,
    );
    await sql`DELETE FROM assistant_conversations WHERE owner_id = ${titular}`.execute(banco);
    await banco.deleteFrom("ai_usage").where("owner_id", "=", titular).execute();
    await banco.deleteFrom("ai_permissions").where("owner_id", "=", titular).execute();
    await sql`DELETE FROM assistant_proposals WHERE owner_id = ${titular}`.execute(banco);
    await sql`DELETE FROM personal_rule_items WHERE owner_id = ${titular}`.execute(banco);
    await sql`DELETE FROM personal_rule_runs WHERE owner_id = ${titular}`.execute(banco);
    await sql`DELETE FROM personal_rules WHERE owner_id = ${titular}`.execute(banco);
  },
});
