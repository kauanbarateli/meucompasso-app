/**
 * O que Projetos apaga de vez. O banco não tem cascata: os vínculos saem antes do projeto ou da
 * tarefa, na mesma transação, e o diário conta à cópia o que saiu.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { anotarNoDiario, type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import { lerTarefasVencidas } from "@app/tarefas/servidor";
import { sql } from "kysely";
import { tabelas } from "./tabelas.ts";

/** Os projetos excluídos há mais que o prazo, e os vínculos desligados há mais que ele. */
export async function apagarAnteriores(
  contexto: Contexto,
  limite: Instante,
  apagarParticipantes?: (contexto: Contexto, ids: readonly Id[]) => Promise<void>,
) {
  // O contador antes das linhas, na ordem de todo comando.
  await travarContadorDeMudancas(contexto);
  const banco = tabelas(contexto);
  const antigos = banco
    .selectFrom("projects")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "<", limite);
  if (apagarParticipantes) {
    const ligados = await banco
      .selectFrom("project_clickup_tasks")
      .select("task_id")
      .where("owner_id", "=", contexto.titular)
      .where("project_id", "in", antigos)
      .execute();
    const historico = await banco
      .selectFrom("project_delegations")
      .select("task_id")
      .where("owner_id", "=", contexto.titular)
      .where("project_id", "in", antigos)
      .execute();
    await apagarParticipantes(contexto, [
      ...new Set([...ligados, ...historico].map(({ task_id }) => task_id as Id)),
    ]);
  }
  // O histórico e os nomes de terceiros saem com o projeto. Uma proposta incerta mantém
  // somente os identificadores técnicos necessários para reconhecer a resposta tardia.
  await banco
    .deleteFrom("project_delegations")
    .where("owner_id", "=", contexto.titular)
    .where("project_id", "in", antigos)
    .where("confirmed_at", "is not", null)
    .execute();
  await banco
    .updateTable("project_delegations")
    .set({ project_id: null, recipients: sql`'[]'::jsonb` })
    .where("owner_id", "=", contexto.titular)
    .where("project_id", "in", antigos)
    .where("confirmed_at", "is", null)
    .execute();
  const ligacoes = await banco
    .deleteFrom("project_links")
    .where("owner_id", "=", contexto.titular)
    .where("project_id", "in", antigos)
    .returning(["id", "version"])
    .execute();
  const tarefas = await banco
    .updateTable("project_tasks")
    .set({ project_id: null, version: sql`version + 1` })
    .where("owner_id", "=", contexto.titular)
    .where("project_id", "in", antigos)
    .returning(["task_id", "version"])
    .execute();
  await anotarNoDiario(contexto, [
    ...ligacoes.map(({ id, version }) => ({
      tipo: "vinculo_de_projeto",
      id: id as Id,
      versao: version,
    })),
    ...tarefas.map(({ task_id, version }) => ({
      tipo: "projeto_da_tarefa",
      id: task_id as Id,
      versao: version,
    })),
  ]);
  await banco
    .deleteFrom("projects")
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "<", limite)
    .execute();
  // O desligado já saiu da cópia quando foi desligado: aqui não há o que anotar.
  await banco
    .deleteFrom("project_links")
    .where("owner_id", "=", contexto.titular)
    .where("removed_at", "<", limite)
    .execute();
}

/** O projeto de cada tarefa que a limpeza de Tarefas vai apagar com este corte. */
export async function soltarTarefasVencidas(contexto: Contexto, limite: Instante) {
  // Travado antes de ler: ninguém restaura a tarefa entre a leitura e a saída.
  await travarContadorDeMudancas(contexto);
  const vencidas = await lerTarefasVencidas(contexto, limite);
  if (!vencidas.length) return;
  const saidas = await tabelas(contexto)
    .deleteFrom("project_tasks")
    .where("owner_id", "=", contexto.titular)
    .where("task_id", "in", vencidas)
    .returning(["task_id", "version"])
    .execute();
  await anotarNoDiario(
    contexto,
    saidas.map(({ task_id, version }) => ({
      tipo: "projeto_da_tarefa",
      id: task_id as Id,
      versao: version,
    })),
  );
}
