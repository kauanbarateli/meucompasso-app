import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { PaginaClickUp } from "@app/conectores/clickup/tarefas";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { tarefaRecebida } from "../contrato.ts";
import { agruparSituacao } from "../dominio.ts";

export const CONSULTAR_TAREFAS = "consultar_tarefas";
export interface AutorizarPersistencia {
  servicoValido(contexto: Contexto, conexao: Id): Promise<boolean>;
  publicarConteudo(
    contexto: Contexto,
    alvo: { conexao: Id; permissao: string; geracao: number },
    gravar: (contexto: Contexto) => Promise<void>,
  ): Promise<boolean>;
}
interface Alvo {
  conexao: Id;
  geracao: number;
  workspace: string;
}

/** Uma seleção nova abandona apenas a carga parcial; a coleção confirmada continua visível. */
export async function iniciarCargaPersistida(
  contexto: Contexto,
  conexoes: AutorizarPersistencia,
  alvo: Alvo,
  escolha: {
    id: Id;
    responsavel: string;
    listas: readonly string[];
    fechadasDesde: Instante;
  },
) {
  if (!alvo.workspace || escolha.listas.some((lista) => !lista))
    throw new Error("Seleção inválida.");
  if (!(await conexoes.servicoValido(contexto, alvo.conexao))) return false;
  return conexoes.publicarConteudo(
    contexto,
    { conexao: alvo.conexao, permissao: CONSULTAR_TAREFAS, geracao: alvo.geracao },
    async ({ banco, titular, agora }) => {
      await apagarCargas({ banco, titular }, alvo.conexao, alvo.workspace);
      await banco
        .insertInto("clickup_loads")
        .values({
          owner_id: titular,
          id: escolha.id,
          connection_id: alvo.conexao,
          workspace_id: alvo.workspace,
          generation: alvo.geracao,
          assignee_id: escolha.responsavel,
          next_page: 0,
          selected_lists: sql`${JSON.stringify([...new Set(escolha.listas)].sort())}::jsonb`,
          closed_since: escolha.fechadasDesde,
          started_at: agora,
        })
        .execute();
    },
  );
}

/** A geração, a página e a escolha são relidas sob a trava da conexão, na transação da fila. */
export async function gravarPaginaPersistida(
  contexto: Contexto,
  conexoes: AutorizarPersistencia,
  ids: GeradorDeIds,
  alvo: Alvo,
  pagina: number,
  dados: PaginaClickUp,
  cargaId: Id,
  responsavel?: string,
) {
  if (
    !Number.isSafeInteger(pagina) ||
    pagina < 0 ||
    (dados.proxima !== null && dados.proxima !== pagina + 1)
  )
    throw new Error("Página inválida.");
  if (!(await conexoes.servicoValido(contexto, alvo.conexao))) return false;
  let aplicada = false;
  const autorizada = await conexoes.publicarConteudo(
    contexto,
    { conexao: alvo.conexao, permissao: CONSULTAR_TAREFAS, geracao: alvo.geracao },
    async ({ banco, titular, agora }) => {
      const carga = await banco
        .selectFrom("clickup_loads")
        .select(["id", "generation", "next_page", "selected_lists", "assignee_id"])
        .where("owner_id", "=", titular)
        .where("connection_id", "=", alvo.conexao)
        .where("workspace_id", "=", alvo.workspace)
        .forUpdate()
        .executeTakeFirst();
      if (!carga || carga.generation !== alvo.geracao || carga.id !== cargaId) return;
      if (
        (!carga.assignee_id && !responsavel) ||
        (responsavel && carga.assignee_id && carga.assignee_id !== responsavel)
      )
        return;
      if (pagina < carga.next_page) {
        aplicada = true;
        return;
      }
      if (
        pagina !== carga.next_page ||
        !Array.isArray(carga.selected_lists) ||
        !carga.selected_lists.every((item: unknown) => typeof item === "string")
      )
        return;
      const selecionadas = new Set<string>(carga.selected_lists as string[]);
      const unicas = new Map(
        dados.tarefas
          .filter((tarefa) => selecionadas.has(tarefa.lista))
          .map((tarefa) => [tarefa.id, tarefa]),
      );
      if (unicas.size) {
        await banco
          .insertInto("clickup_load_items")
          .values(
            [...unicas.values()].map((tarefa) => ({
              owner_id: titular,
              connection_id: alvo.conexao,
              workspace_id: alvo.workspace,
              external_id: tarefa.id,
              content: sql`${JSON.stringify(tarefa)}::jsonb`,
            })),
          )
          .onConflict((conflito) =>
            conflito
              .columns(["owner_id", "connection_id", "workspace_id", "external_id"])
              .doUpdateSet((e) => ({ content: e.ref("excluded.content") })),
          )
          .execute();
      }
      if (dados.proxima !== null) {
        await banco
          .updateTable("clickup_loads")
          .set({ next_page: dados.proxima, assignee_id: carga.assignee_id || responsavel || "" })
          .where("owner_id", "=", titular)
          .where("connection_id", "=", alvo.conexao)
          .where("workspace_id", "=", alvo.workspace)
          .execute();
        aplicada = true;
        return;
      }
      const pendentes = await banco
        .selectFrom("clickup_load_items")
        .select(["external_id", "content"])
        .where("owner_id", "=", titular)
        .where("connection_id", "=", alvo.conexao)
        .where("workspace_id", "=", alvo.workspace)
        .orderBy("external_id")
        .execute();
      if (pendentes.length) {
        const situacoes = new Map(
          pendentes.map(({ content }) => {
            const tarefa = tarefaRecebida.parse(content);
            return [tarefa.situacao, agruparSituacao(tarefa.tipo)] as const;
          }),
        );
        await banco
          .insertInto("clickup_status_groups")
          .values(
            [...situacoes].map(([original, grupo]) => ({
              owner_id: titular,
              id: ids.novo(),
              connection_id: alvo.conexao,
              workspace_id: alvo.workspace,
              original_status: original,
              local_group: grupo,
              changed_at: agora,
              changed_channel: "trabalho",
            })),
          )
          .onConflict((c) =>
            c.columns(["owner_id", "connection_id", "workspace_id", "original_status"]).doNothing(),
          )
          .execute();
        await banco
          .insertInto("clickup_task_links")
          .values(
            pendentes.map((item) => ({
              owner_id: titular,
              id: ids.novo(),
              workspace_id: alvo.workspace,
              external_id: item.external_id,
            })),
          )
          .onConflict((conflito) =>
            conflito.columns(["owner_id", "workspace_id", "external_id"]).doNothing(),
          )
          .execute();
      }
      const linksDaOrigem = banco
        .selectFrom("clickup_task_links")
        .select("id")
        .where("owner_id", "=", titular)
        .where("workspace_id", "=", alvo.workspace);
      await banco
        .deleteFrom("clickup_task_access")
        .where("owner_id", "=", titular)
        .where("connection_id", "=", alvo.conexao)
        .where("task_id", "in", linksDaOrigem)
        .execute();
      if (pendentes.length) {
        const links = await banco
          .selectFrom("clickup_task_links")
          .select(["id", "external_id"])
          .where("owner_id", "=", titular)
          .where("workspace_id", "=", alvo.workspace)
          .where(
            "external_id",
            "in",
            pendentes.map((item) => item.external_id),
          )
          .execute();
        const porId = new Map(links.map((item) => [item.external_id, item.id]));
        await banco
          .insertInto("clickup_task_access")
          .values(
            pendentes.map((item) => {
              const local = porId.get(item.external_id);
              if (!local) throw new Error("Vínculo da tarefa indisponível.");
              return {
                owner_id: titular,
                connection_id: alvo.conexao,
                task_id: local,
                content: sql`${JSON.stringify(item.content)}::jsonb`,
              };
            }),
          )
          .execute();
      }
      await banco
        .updateTable("clickup_catalog")
        .set({ loaded_at: agora })
        .where("owner_id", "=", titular)
        .where("connection_id", "=", alvo.conexao)
        .where("workspace_id", "=", alvo.workspace)
        .where("kind", "=", "workspace")
        .execute();
      await apagarCargas({ banco, titular }, alvo.conexao, alvo.workspace);
      aplicada = true;
    },
  );
  return autorizada && aplicada;
}

/** As cargas da conexão, ou só a de um espaço: as páginas saem antes da carga. */
async function apagarCargas(
  { banco, titular }: Pick<Contexto, "banco" | "titular">,
  conexao: Id,
  workspace?: string,
) {
  for (const tabela of ["clickup_load_items", "clickup_loads"] as const) {
    let apagar = banco
      .deleteFrom(tabela)
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao);
    if (workspace !== undefined) apagar = apagar.where("workspace_id", "=", workspace);
    await apagar.execute();
  }
}

/** A desconexão remove conteúdo e rascunho, mas mantém o vínculo das anotações próprias. */
export async function apagarCopiaDaConexao(
  contexto: Pick<Contexto, "banco" | "titular">,
  conexao: Id,
) {
  await contexto.banco
    .deleteFrom("clickup_status_groups")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .execute();
  await contexto.banco
    .deleteFrom("clickup_discoveries")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .execute();
  await apagarCargas(contexto, conexao);
  await contexto.banco
    .deleteFrom("clickup_catalog")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .execute();
  await contexto.banco
    .deleteFrom("clickup_task_access")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .execute();
}
