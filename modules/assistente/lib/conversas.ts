import { randomUUID } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import {
  agendar,
  anotarNoDiario,
  type Contexto,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import type { RespostaDaPerguntaLivre } from "../contrato.ts";

/** Portas de MC25-02, fornecidas pela montagem; a execução não passa pelo assistente. */
export interface IntegracaoDePropostas {
  acoesDisponiveis(contexto: Contexto): Promise<
    readonly {
      nome: string;
      risco: "reversivel" | "externa" | "financeira";
      descricao: string;
      esquema: Record<string, unknown>;
    }[]
  >;
  apagarPropostasDaConversa(contexto: Contexto, conversa: Id): Promise<void>;
  registrarPropostas(
    contexto: Contexto,
    dados: {
      conversa: Id;
      propostas: readonly { acao: string; entrada: Record<string, unknown> }[];
      consultados: readonly Id[];
    },
  ): Promise<{ gravadas: readonly Id[]; descartadas: number }>;
}

export interface Conversa {
  id: Id;
  question: string;
  state: "preparando" | "respondida" | "indisponivel";
  response: unknown;
  version: number;
  created_at: Date;
  changed_at: Date;
  changed_channel: string;
}

/** Só quem criou a linha pode chamar o fornecedor; a repetição relê a mesma conversa. */
export async function iniciarConversa(contexto: Contexto, id: Id, pergunta: string, canal: string) {
  const { banco, titular, agora } = contexto;
  await travarContadorDeMudancas(contexto);
  const criada = await sql<{ id: string }>`
    INSERT INTO assistant_conversations (owner_id, id, question, state, created_at, changed_at, changed_channel)
    SELECT ${titular}, ${id}, ${pergunta}, 'preparando', ${agora}, ${agora}, ${canal}
    WHERE NOT EXISTS (SELECT FROM assistant_conversation_withdrawals
      WHERE owner_id = ${titular} AND conversation_id = ${id})
    ON CONFLICT (owner_id, id) DO NOTHING RETURNING id`.execute(banco);
  if (criada.rows.length)
    await anotarNoDiario(contexto, [{ tipo: "conversaDoAssistente", id, versao: 1 }]);
  let atual = await lerConversa(contexto, id);
  if (!atual || atual.question !== pergunta) return { situacao: "conflito" as const };
  // Um processo pode cair depois de despachar. Nunca repetimos o envio sem saber seu custo.
  if (
    !criada.rows.length &&
    atual.state === "preparando" &&
    Date.parse(agora) - atual.created_at.getTime() > 120_000
  ) {
    await marcarConversaIndisponivel(contexto, id);
    atual = await lerConversa(contexto, id);
    if (!atual) return { situacao: "conflito" as const };
  }
  return {
    situacao: criada.rows.length ? ("criada" as const) : ("repetida" as const),
    conversa: atual,
  };
}

export async function lerConversa(
  { banco, titular, agora }: Contexto,
  id: Id,
): Promise<Conversa | null> {
  const { rows } = await sql<Conversa>`
    SELECT id, question, state, response, version, created_at, changed_at, changed_channel FROM assistant_conversations
    WHERE owner_id = ${titular} AND id = ${id}
      AND created_at >= ${agora}::timestamptz - interval '90 days'`.execute(banco);
  return rows[0] ?? null;
}

/** Só termina a linha ainda existente: apagar durante o transporte não a recria. */
export async function concluirConversa(
  contexto: Contexto,
  id: Id,
  resposta: RespostaDaPerguntaLivre,
  propostas?: { portas: IntegracaoDePropostas; consultados: readonly Id[] },
  transcricoes: readonly Id[] = [],
) {
  const { banco, titular, agora } = contexto;
  await travarContadorDeMudancas(contexto);
  const distintas = [...new Set(transcricoes)];
  if (distintas.length) {
    const existentes = await sql<{ id: string }>`SELECT id FROM drive_transcripts
      WHERE owner_id = ${titular} AND id = ANY(${distintas}::uuid[]) FOR KEY SHARE`.execute(banco);
    if (existentes.rows.length !== distintas.length) return false;
  }
  const { rows } = await sql<{ id: string; version: number }>`
    UPDATE assistant_conversations SET state = 'respondida', read_transcripts = ${distintas}::uuid[], response = ${JSON.stringify({ texto: resposta.texto, referencias: resposta.referencias, contagem: resposta.contagem })}::jsonb,
      version = version + 1, changed_at = ${agora}, changed_channel = 'assistente'
    WHERE owner_id = ${titular} AND id = ${id} AND state = 'preparando' RETURNING id, version`.execute(
    banco,
  );
  if (rows.length !== 1 || !rows[0]) return false;
  await anotarNoDiario(contexto, [{ tipo: "conversaDoAssistente", id, versao: rows[0].version }]);
  if (propostas && resposta.propostas?.length) {
    await propostas.portas.registrarPropostas(contexto, {
      conversa: id,
      propostas: resposta.propostas,
      consultados: propostas.consultados,
    });
  }
  return true;
}

export async function marcarConversaIndisponivel(contexto: Contexto, id: Id) {
  const { banco, titular, agora } = contexto;
  await travarContadorDeMudancas(contexto);
  const { rows } = await sql<{
    version: number;
  }>`UPDATE assistant_conversations SET state = 'indisponivel', version = version + 1,
    changed_at = ${agora}, changed_channel = 'assistente'
    WHERE owner_id = ${titular} AND id = ${id} AND state = 'preparando' RETURNING version`.execute(
    banco,
  );
  if (rows[0])
    await anotarNoDiario(contexto, [{ tipo: "conversaDoAssistente", id, versao: rows[0].version }]);
}

export async function apagarConversa(
  contexto: Contexto,
  id: Id,
  propostas: Pick<IntegracaoDePropostas, "apagarPropostasDaConversa">,
) {
  await sql`INSERT INTO assistant_conversation_withdrawals (owner_id, conversation_id, withdrawn_at)
    VALUES (${contexto.titular}, ${id}, ${contexto.agora})
    ON CONFLICT (owner_id, conversation_id) DO NOTHING`.execute(contexto.banco);
  await propostas.apagarPropostasDaConversa(contexto, id);
  await agendar(contexto, {
    id: randomUUID() as Id,
    modulo: "assistente",
    tipo: "exclusao_conversa",
    entidade: id,
  });
  await sql`DELETE FROM assistant_conversations WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(
    contexto.banco,
  );
}
