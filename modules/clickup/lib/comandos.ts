import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Campos, ComandoComImpedimento, Contexto } from "@app/servidor/modulo";
import { z } from "zod";
import { garantirCanalDeAvisos } from "./avisos-persistidos.ts";
import { type AoTerminarABusca, agendarDescoberta, anotarDescoberta } from "./descoberta.ts";
import {
  type AutorizarPersistencia,
  CONSULTAR_TAREFAS,
  iniciarCargaPersistida,
} from "./persistencia.ts";
import { agendarCarga } from "./trabalho.ts";

const pedido = z.strictObject({
  connection_id: z.uuid(),
  workspace_id: z.string().min(1).max(255),
});
export type AutorizacaoDaCarga = AutorizarPersistencia;

async function selecao(contexto: Contexto, conexao: Id, workspace: string) {
  const linhas = await contexto.banco
    .selectFrom("clickup_catalog")
    .select("external_id")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .where("workspace_id", "=", workspace)
    .where("kind", "=", "list")
    .where("selected", "=", true)
    .execute();
  return linhas.map((linha) => linha.external_id as string);
}

/** A carga das listas de um espaço de trabalho: a linha dela e o trabalho na fila. */
async function comecarCarga(
  contexto: Contexto,
  portas: AutorizacaoDaCarga,
  ids: GeradorDeIds,
  comAvisos: boolean,
  { id, conexao, geracao, workspace }: { id: Id; conexao: Id; geracao: number; workspace: string },
  listas: readonly string[],
) {
  const fechadasDesde = instante(
    new Date(Date.parse(contexto.agora) - 30 * 86_400_000).toISOString(),
  );
  const iniciada = await iniciarCargaPersistida(
    contexto,
    portas,
    { conexao, geracao, workspace },
    { id, responsavel: "", listas, fechadasDesde },
  );
  if (!iniciada) throw new Error("Conexão indisponível.");
  await agendarCarga(contexto, ids, id, conexao);
  if (comAvisos) await garantirCanalDeAvisos(contexto, ids, { conexao, workspace, geracao });
}

/**
 * "Trazer minhas tarefas" é a escolha: sem filtro anterior, fica escolhido tudo o que a chave
 * alcança; com filtro, vale o filtro. A carga de cada espaço de trabalho entra na fila.
 */
export function trazerDepoisDaBusca(
  portas: AutorizacaoDaCarga,
  ids: GeradorDeIds,
  comAvisos: boolean,
): AoTerminarABusca {
  return async (contexto, { conexao, geracao }) => {
    const { banco, titular, agora } = contexto;
    const escolhida = await banco
      .selectFrom("clickup_catalog")
      .select("id")
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao)
      .where("kind", "!=", "workspace")
      .where("selected", "=", true)
      .limit(1)
      .executeTakeFirst();
    if (!escolhida)
      await banco
        .updateTable("clickup_catalog")
        .set((e) => ({
          selected: true,
          version: e("version", "+", 1),
          changed_at: agora,
          changed_channel: "trabalho",
        }))
        .where("owner_id", "=", titular)
        .where("connection_id", "=", conexao)
        .where("kind", "!=", "workspace")
        .where("no_access", "=", false)
        .execute();
    const espacos = await banco
      .selectFrom("clickup_catalog")
      .select("workspace_id")
      .distinct()
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao)
      .where("kind", "=", "list")
      .where("selected", "=", true)
      .execute();
    for (const { workspace_id } of espacos) {
      const workspace = workspace_id as string;
      await comecarCarga(
        contexto,
        portas,
        ids,
        comAvisos,
        { id: ids.novo(), conexao, geracao, workspace },
        await selecao(contexto, conexao, workspace),
      );
    }
  };
}

export function comandoDeCarga(
  portas: AutorizacaoDaCarga,
  ids: GeradorDeIds,
  comAvisos = false,
): ComandoComImpedimento {
  return {
    operacao: "criar",
    soNoAplicativo: true,
    campos: pedido,
    async impedimento(contexto, _id, campos: Campos) {
      const { connection_id, workspace_id } = pedido.parse(campos);
      const conexao = connection_id as Id;
      const geracao = await portas.geracaoDoConteudo(contexto, {
        conexao,
        permissao: CONSULTAR_TAREFAS,
      });
      if (geracao === null || !(await portas.servicoValido(contexto, conexao)))
        return { code: "sem_permissao", message: "A conexão não permite consultar tarefas." };
      if (!(await selecao(contexto, conexao, workspace_id)).length)
        return { code: "sem_listas", message: "Escolha ao menos uma lista." };
      return null;
    },
    entidade: {
      tipo: "cargaClickUp",
      async ler({ banco, titular }, id) {
        const carga = await banco
          .selectFrom("clickup_loads")
          .select(["version", "started_at"])
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .executeTakeFirst();
        return carga
          ? {
              versao: carga.version as number,
              campos: {},
              alteradoEm: instante(new Date(carga.started_at).toISOString()),
              canal: "trabalho",
            }
          : null;
      },
      async inserir(contexto, id, alteracao) {
        const { connection_id, workspace_id } = pedido.parse(alteracao.campos);
        const conexao = connection_id as Id;
        const geracao = await portas.geracaoDoConteudo(contexto, {
          conexao,
          permissao: CONSULTAR_TAREFAS,
        });
        if (geracao === null) throw new Error("Conexão indisponível.");
        const listas = await selecao(contexto, conexao, workspace_id);
        if (!listas.length) throw new Error("Escolha indisponível.");
        await comecarCarga(
          contexto,
          portas,
          ids,
          comAvisos,
          { id, conexao, geracao, workspace: workspace_id },
          listas,
        );
      },
      async atualizar() {
        throw new Error("A carga não aceita edição.");
      },
      async remover() {
        throw new Error("A carga não aceita exclusão.");
      },
    },
  };
}

const pedidoDeDescoberta = z.strictObject({
  connection_id: z.uuid(),
  trazer: z.literal(true).optional(),
});
const escolha = z.strictObject({ selected: z.boolean() });

export function comandoDeDescoberta(
  portas: AutorizacaoDaCarga,
  ids: GeradorDeIds,
): ComandoComImpedimento {
  return {
    operacao: "criar",
    soNoAplicativo: true,
    campos: pedidoDeDescoberta,
    async impedimento(contexto, _id, campos) {
      const conexao = pedidoDeDescoberta.parse(campos).connection_id as Id;
      const geracao = await portas.geracaoDoConteudo(contexto, {
        conexao,
        permissao: CONSULTAR_TAREFAS,
      });
      return geracao !== null && (await portas.servicoValido(contexto, conexao))
        ? null
        : { code: "sem_permissao", message: "A conexão não permite consultar tarefas." };
    },
    entidade: {
      tipo: "descobertaClickUp",
      async ler({ banco, titular }, id) {
        const linha = await banco
          .selectFrom("clickup_discoveries")
          .select("started_at")
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .executeTakeFirst();
        return linha
          ? {
              versao: 1,
              campos: {},
              alteradoEm: instante(new Date(linha.started_at).toISOString()),
              canal: "trabalho",
            }
          : null;
      },
      async inserir(contexto, id, alteracao) {
        const { connection_id, trazer } = pedidoDeDescoberta.parse(alteracao.campos);
        const conexao = connection_id as Id;
        const geracao = await portas.geracaoDoConteudo(contexto, {
          conexao,
          permissao: CONSULTAR_TAREFAS,
        });
        if (geracao === null) throw new Error("Conexão indisponível.");
        const publicada = await portas.publicarConteudo(
          contexto,
          { conexao, permissao: CONSULTAR_TAREFAS, geracao },
          (publicacao) => anotarDescoberta(publicacao, { id, conexao, geracao, trazer }),
        );
        if (!publicada) throw new Error("Conexão indisponível.");
        await agendarDescoberta(contexto, ids, id, conexao);
      },
      async atualizar() {
        throw new Error("A descoberta não aceita edição.");
      },
      async remover() {
        throw new Error("A descoberta não aceita exclusão.");
      },
    },
  };
}

export function comandoDeEscolha(portas: AutorizacaoDaCarga): ComandoComImpedimento {
  return {
    operacao: "editar",
    soNoAplicativo: true,
    campos: escolha,
    entidade: {
      tipo: "escolhaClickUp",
      async ler(contexto, id) {
        const linha = await contexto.banco
          .selectFrom("clickup_catalog")
          .select(["connection_id", "selected", "version", "changed_at", "changed_channel", "kind"])
          .where("owner_id", "=", contexto.titular)
          .where("id", "=", id)
          .where("kind", "!=", "workspace")
          .forUpdate()
          .executeTakeFirst();
        if (!linha) return null;
        const conexao = linha.connection_id as Id;
        if (
          !(await portas.servicoValido(contexto, conexao)) ||
          (await portas.geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_TAREFAS })) ===
            null
        )
          return null;
        return {
          versao: linha.version as number,
          campos: { selected: linha.selected },
          alteradoEm: instante(new Date(linha.changed_at).toISOString()),
          canal: linha.changed_channel,
        };
      },
      async atualizar(contexto, id, alteracao) {
        const { selected } = escolha.parse(alteracao.campos);
        const { banco, titular } = contexto;
        const item = await banco
          .selectFrom("clickup_catalog")
          .select(["connection_id", "workspace_id", "kind", "external_id"])
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .executeTakeFirstOrThrow();
        await banco
          .updateTable("clickup_catalog")
          .set({
            selected,
            version: alteracao.versao,
            changed_at: alteracao.agora,
            changed_channel: alteracao.canal,
          })
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .execute();
        if (item.kind === "space")
          await banco
            .updateTable("clickup_catalog")
            .set((e) => ({
              selected,
              version: e("version", "+", 1),
              changed_at: alteracao.agora,
              changed_channel: alteracao.canal,
            }))
            .where("owner_id", "=", titular)
            .where("connection_id", "=", item.connection_id)
            .where("workspace_id", "=", item.workspace_id)
            .where("kind", "=", "list")
            .where("space_id", "=", item.external_id)
            .execute();
      },
      async inserir() {
        throw new Error("A descoberta cria as escolhas.");
      },
      async remover() {
        throw new Error("A descoberta remove as escolhas.");
      },
    },
  };
}

const agrupamento = z.strictObject({ local_group: z.enum(["open", "in_progress", "done"]) });
export function comandoDeAgrupamento(portas: AutorizacaoDaCarga): ComandoComImpedimento {
  return {
    operacao: "editar",
    soNoAplicativo: true,
    campos: agrupamento,
    entidade: {
      tipo: "agrupamentoClickUp",
      async ler(contexto, id) {
        const linha = await contexto.banco
          .selectFrom("clickup_status_groups")
          .select(["connection_id", "local_group", "version", "changed_at", "changed_channel"])
          .where("owner_id", "=", contexto.titular)
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
        if (!linha) return null;
        const conexao = linha.connection_id as Id;
        if (
          !(await portas.servicoValido(contexto, conexao)) ||
          (await portas.geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_TAREFAS })) ===
            null
        )
          return null;
        return {
          versao: linha.version as number,
          campos: { local_group: linha.local_group },
          alteradoEm: instante(new Date(linha.changed_at).toISOString()),
          canal: linha.changed_channel,
        };
      },
      async atualizar({ banco, titular }, id, alteracao) {
        const { local_group } = agrupamento.parse(alteracao.campos);
        await banco
          .updateTable("clickup_status_groups")
          .set({
            local_group,
            version: alteracao.versao,
            changed_at: alteracao.agora,
            changed_channel: alteracao.canal,
          })
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .execute();
      },
      async inserir() {
        throw new Error("A carga identifica as situações.");
      },
      async remover() {
        throw new Error("A desconexão remove as situações.");
      },
    },
  };
}
