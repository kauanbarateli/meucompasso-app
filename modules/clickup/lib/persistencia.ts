import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { PaginaClickUp } from "@app/conectores/clickup/tarefas";
import { omitirNomesDasDelegacoes } from "@app/projetos/servidor";
import { type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import { type AvisarQuemPropos, omitirNomesDaConexao } from "@app/servidor/operacoes";
import { sql } from "kysely";
import { caberNaCopia, tarefaRecebida } from "../contrato.ts";
import { agruparSituacao } from "../dominio.ts";

export const CONSULTAR_TAREFAS = "consultar_tarefas";
export interface AutorizarPersistencia {
  alvosDeDelegacoesPendentes?(contexto: Contexto): Promise<readonly string[]>;
  servicoValido(contexto: Contexto, conexao: Id): Promise<boolean>;
  geracaoDoConteudo(
    contexto: Contexto,
    alvo: { conexao: Id; permissao: string },
  ): Promise<number | null>;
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
  return seAutorizada(contexto, conexoes, alvo, async ({ banco, titular, agora }) => {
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
  });
}

/**
 * Confere a geração sem marcar a conexão como atualizada: começar uma carga e receber uma página
 * do meio não mudam a lista, e "Última atualização" não pode dizer que mudaram.
 */
async function seAutorizada(
  contexto: Contexto,
  conexoes: AutorizarPersistencia,
  alvo: Alvo,
  gravar: (contexto: Contexto) => Promise<void>,
) {
  const geracao = await conexoes.geracaoDoConteudo(contexto, {
    conexao: alvo.conexao,
    permissao: CONSULTAR_TAREFAS,
  });
  if (geracao !== alvo.geracao) return false;
  await gravar(contexto);
  return true;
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
  await travarContadorDeMudancas(contexto);
  if (!(await conexoes.servicoValido(contexto, alvo.conexao))) return false;
  let aplicada = false;
  const gravar = async ({ banco, titular, agora }: Contexto) => {
    const carga = await banco
      .selectFrom("clickup_loads")
      .select(["id", "generation", "next_page", "selected_lists", "assignee_id", "closed_since"])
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
        .map((tarefa) => [tarefa.id, caberNaCopia(tarefa)]),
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
    const antes = await banco
      .selectFrom("clickup_task_access as a")
      .innerJoin("clickup_task_links as l", (j) =>
        j.onRef("l.owner_id", "=", "a.owner_id").onRef("l.id", "=", "a.task_id"),
      )
      .select(["a.task_id", "l.external_id", "a.content"])
      .where("a.owner_id", "=", titular)
      .where("a.connection_id", "=", alvo.conexao)
      .where("l.workspace_id", "=", alvo.workspace)
      .execute();
    const pendentesDeDelegacao = new Set(
      (await conexoes.alvosDeDelegacoesPendentes?.(contexto)) ?? [],
    );
    const protegidas = antes
      .filter((item) => pendentesDeDelegacao.has(item.external_id))
      .map((item) => item.task_id);
    const linksDaOrigem = banco
      .selectFrom("clickup_task_links")
      .select("id")
      .where("owner_id", "=", titular)
      .where("workspace_id", "=", alvo.workspace);
    let apagarAcessos = banco
      .deleteFrom("clickup_task_access")
      .where("owner_id", "=", titular)
      .where("connection_id", "=", alvo.conexao)
      .where("task_id", "in", linksDaOrigem);
    if (protegidas.length) apagarAcessos = apagarAcessos.where("task_id", "not in", protegidas);
    await apagarAcessos.execute();
    const publicar = pendentes.filter((item) => !pendentesDeDelegacao.has(item.external_id));
    if (publicar.length) {
      const links = await banco
        .selectFrom("clickup_task_links")
        .select(["id", "external_id"])
        .where("owner_id", "=", titular)
        .where("workspace_id", "=", alvo.workspace)
        .where(
          "external_id",
          "in",
          publicar.map((item) => item.external_id),
        )
        .execute();
      const porId = new Map(links.map((item) => [item.external_id, item.id]));
      await banco
        .insertInto("clickup_task_access")
        .values(
          publicar.map((item) => {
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
    const recebidos = new Set(pendentes.map((item) => item.external_id));
    const desde = new Date(carga.closed_since).getTime();
    // Lista desmarcada e conclusão que saiu da janela não são "deixou de estar atribuída a você".
    const candidatos = antes
      .filter((item) => {
        if (recebidos.has(item.external_id) || pendentesDeDelegacao.has(item.external_id))
          return false;
        const { lista, fechadaEm } = tarefaRecebida.parse(item.content);
        return selecionadas.has(lista) && !(fechadaEm !== null && Number(fechadaEm) < desde);
      })
      .map((item) => item.task_id);
    if (candidatos.length) {
      const ainda = await banco
        .selectFrom("clickup_task_access")
        .select(["task_id", "connection_id"])
        .where("owner_id", "=", titular)
        .where("task_id", "in", candidatos)
        .execute();
      const ativas = new Map<string, boolean>();
      for (const item of ainda)
        if (!ativas.has(item.connection_id))
          ativas.set(
            item.connection_id,
            await conexoes.servicoValido(contexto, item.connection_id as Id),
          );
      const comAcesso = new Set(
        ainda.filter((item) => ativas.get(item.connection_id)).map((item) => item.task_id),
      );
      const perdidos = candidatos.filter((id) => !comAcesso.has(id));
      if (perdidos.length)
        await banco
          .insertInto("clickup_notice_losses")
          .values(
            perdidos.map((id) => ({
              owner_id: titular,
              task_id: id,
              connection_id: alvo.conexao,
              lost_at: agora,
            })),
          )
          .onConflict((c) =>
            c.columns(["owner_id", "task_id", "connection_id"]).doUpdateSet({ lost_at: agora }),
          )
          .execute();
    }
    if (pendentes.length) {
      const idsRecebidos = await banco
        .selectFrom("clickup_task_links")
        .select("id")
        .where("owner_id", "=", titular)
        .where("workspace_id", "=", alvo.workspace)
        .where(
          "external_id",
          "in",
          pendentes.map((item) => item.external_id),
        )
        .execute();
      if (idsRecebidos.length)
        await banco
          .deleteFrom("clickup_notice_losses")
          .where("owner_id", "=", titular)
          .where(
            "task_id",
            "in",
            idsRecebidos.map((item) => item.id),
          )
          .execute();
    }
    await banco
      .updateTable("clickup_catalog")
      .set({ loaded_at: agora, no_access: false })
      .where("owner_id", "=", titular)
      .where("connection_id", "=", alvo.conexao)
      .where("workspace_id", "=", alvo.workspace)
      .where("kind", "=", "workspace")
      .execute();
    await apagarCargas({ banco, titular }, alvo.conexao, alvo.workspace);
    aplicada = true;
  };
  const autorizada =
    dados.proxima === null
      ? await conexoes.publicarConteudo(
          contexto,
          { conexao: alvo.conexao, permissao: CONSULTAR_TAREFAS, geracao: alvo.geracao },
          gravar,
        )
      : await seAutorizada(contexto, conexoes, alvo, gravar);
  return autorizada && aplicada;
}

/** Sem trabalho que a termine, a carga parcial travaria "Atualizar agora" para sempre. */
export async function abandonarCarga(contexto: Pick<Contexto, "banco" | "titular">, carga: Id) {
  const linha = await contexto.banco
    .selectFrom("clickup_loads")
    .select(["connection_id", "workspace_id"])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", carga)
    .forUpdate()
    .executeTakeFirst();
  if (linha) await apagarCargas(contexto, linha.connection_id as Id, linha.workspace_id);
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

/** Nenhuma lista escolhida no espaço: a cópia dele sai, e o vínculo das anotações fica. */
export async function retirarEspacoDaCopia(
  contexto: Pick<Contexto, "banco" | "titular">,
  conexao: Id,
  workspace: string,
) {
  const { banco, titular } = contexto;
  await apagarCargas(contexto, conexao, workspace);
  await banco
    .deleteFrom("clickup_task_access")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where(
      "task_id",
      "in",
      banco
        .selectFrom("clickup_task_links")
        .select("id")
        .where("owner_id", "=", titular)
        .where("workspace_id", "=", workspace),
    )
    .execute();
}

/** Canais e o que chegou por eles, de uma conexão ou de todas. O banco apaga a chave junto. */
export async function apagarCanais(
  { banco, titular }: Pick<Contexto, "banco" | "titular">,
  conexao?: Id,
) {
  let canais = banco
    .selectFrom("clickup_notice_channels")
    .select("id")
    .where("owner_id", "=", titular);
  if (conexao) canais = canais.where("connection_id", "=", conexao);
  for (const tabela of [
    "clickup_notice_events",
    "clickup_notice_watermarks",
    "clickup_notice_pending",
  ] as const)
    await banco
      .deleteFrom(tabela)
      .where("owner_id", "=", titular)
      .where("channel_id", "in", canais)
      .execute();
  let apagar = banco.deleteFrom("clickup_notice_channels").where("owner_id", "=", titular);
  if (conexao) apagar = apagar.where("connection_id", "=", conexao);
  await apagar.execute();
}

/** A área desligada não guarda chave de canal nem carga pela metade. */
export async function apagarTrabalhoDaArea(contexto: Pick<Contexto, "banco" | "titular">) {
  await apagarCanais(contexto);
  for (const tabela of ["clickup_discoveries", "clickup_load_items", "clickup_loads"] as const)
    await contexto.banco.deleteFrom(tabela).where("owner_id", "=", contexto.titular).execute();
}

/** A desconexão remove conteúdo e rascunho, mas mantém o vínculo das anotações próprias. */
export async function apagarCopiaDaConexao(
  contexto: Pick<Contexto, "banco" | "titular">,
  conexao: Id,
  avisar?: AvisarQuemPropos,
) {
  await omitirNomesDaConexao(contexto, conexao, avisar);
  await omitirNomesDasDelegacoes(contexto, conexao);
  await apagarCanais(contexto, conexao);
  await contexto.banco
    .deleteFrom("clickup_notice_losses")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .execute();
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
