/** A proposta guarda só o necessário para concluir a delegação junto ao projeto. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { tabelas } from "./tabelas.ts";

export async function guardarPropostaDeDelegacao(
  contexto: Contexto,
  proposta: { id: Id; tarefa: Id; conexao: Id; destinatarios: readonly string[]; saiu: boolean },
) {
  const banco = tabelas(contexto);
  const projeto = await banco
    .selectFrom("project_clickup_tasks")
    .select("project_id")
    .where("owner_id", "=", contexto.titular)
    .where("task_id", "=", proposta.tarefa)
    .executeTakeFirst();
  await banco
    .insertInto("project_delegations")
    .values({
      owner_id: contexto.titular,
      id: proposta.id,
      task_id: proposta.tarefa,
      connection_id: proposta.conexao,
      project_id: projeto?.project_id ?? null,
      recipients: sql`${JSON.stringify(proposta.destinatarios)}::jsonb`,
      removed_self: proposta.saiu,
      created_at: contexto.agora,
      confirmed_at: null,
      version: 1,
    })
    .execute();
}

/** Só a confirmação da origem chama esta função, na transação que encerra a operação. */
export async function concluirDelegacao(contexto: Contexto, id: Id) {
  const banco = tabelas(contexto);
  const registro = await banco
    .selectFrom("project_delegations")
    .selectAll()
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  if (!registro) return null;
  if (registro.removed_self && registro.project_id) {
    await banco
      .updateTable("project_delegations")
      .set({ confirmed_at: contexto.agora, version: registro.version + 1 })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  } else {
    await banco
      .deleteFrom("project_delegations")
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  }
  return {
    tarefa: registro.task_id as Id,
    conexao: registro.connection_id as Id,
    saiu: registro.removed_self,
  };
}

/** Só registros de projeto ainda visível, sem título antigo. */
export async function delegacoesDoProjeto(contexto: Contexto, projeto: Id, antes?: Id) {
  const banco = tabelas(contexto);
  const vivo = await banco
    .selectFrom("projects")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", projeto)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (!vivo) return null;
  let consulta = banco
    .selectFrom("project_delegations")
    .select(["id", "task_id", "connection_id", "recipients", "confirmed_at"])
    .where("owner_id", "=", contexto.titular)
    .where("project_id", "=", projeto)
    .where("confirmed_at", "is not", null);
  if (antes) {
    const cursor = await banco
      .selectFrom("project_delegations")
      .select(["id", "confirmed_at"])
      .where("owner_id", "=", contexto.titular)
      .where("project_id", "=", projeto)
      .where("id", "=", antes)
      .where("confirmed_at", "is not", null)
      .executeTakeFirst();
    if (!cursor?.confirmed_at) return null;
    consulta = consulta.where(
      sql<boolean>`(confirmed_at, id) < (${cursor.confirmed_at}::timestamptz, ${cursor.id}::uuid)`,
    );
  }
  const linhas = await consulta
    .orderBy("confirmed_at", "desc")
    .orderBy("id", "desc")
    .limit(21)
    .execute();
  const registros = linhas.slice(0, 20);
  return { registros, continuar: linhas.length > 20 ? (registros.at(-1)?.id ?? null) : null };
}

/** Identifica propostas de delegação entre operações externas ainda em andamento. */
export async function propostasDeDelegacao(contexto: Contexto, ids: readonly Id[]) {
  if (!ids.length) return new Set<string>();
  const linhas = await tabelas(contexto)
    .selectFrom("project_delegations")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("id", "in", [...ids])
    .where("confirmed_at", "is", null)
    .execute();
  return new Set(linhas.map(({ id }) => id));
}

/** Propostas antigas já encerradas não precisam conservar nomes de terceiros. */
export async function apagarPropostasDeDelegacao(
  contexto: Contexto,
  limite: string,
  abertas: readonly Id[],
) {
  let apagar = tabelas(contexto)
    .deleteFrom("project_delegations")
    .where("owner_id", "=", contexto.titular)
    .where("confirmed_at", "is", null)
    .where("created_at", "<", limite);
  if (abertas.length) apagar = apagar.where("id", "not in", [...abertas]);
  await apagar.execute();
}

/** Ao desligar a conexão, a proposta ainda não confirmada não conserva nomes. */
export async function omitirNomesDasDelegacoes(
  contexto: Pick<Contexto, "banco" | "titular">,
  conexao: Id,
) {
  await sql`UPDATE project_delegations SET recipients = '[]'::jsonb
    WHERE owner_id = ${contexto.titular} AND connection_id = ${conexao}
      AND confirmed_at IS NULL`.execute(contexto.banco);
}

/** Só uma delegação confirmada de projeto vivo pode pedir a volta da própria pessoa. */
export async function delegacaoParaRetorno(contexto: Contexto, id: Id, tarefa: Id) {
  return tabelas(contexto)
    .selectFrom("project_delegations as d")
    .innerJoin("projects as p", (j) =>
      j.onRef("p.owner_id", "=", "d.owner_id").onRef("p.id", "=", "d.project_id"),
    )
    .select(["d.connection_id"])
    .where("d.owner_id", "=", contexto.titular)
    .where("d.id", "=", id)
    .where("d.task_id", "=", tarefa)
    .where("d.confirmed_at", "is not", null)
    .where("p.deleted_at", "is", null)
    .executeTakeFirst();
}
