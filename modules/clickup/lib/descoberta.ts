import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  listarEspacosClickUp,
  listarListasClickUp,
  listarPastasClickUp,
  listarWorkspacesClickUp,
  type ResultadoClickUp,
  type TransporteClickUp,
} from "@app/conectores/clickup/tarefas";
import { agendar, type Contexto, type Trabalho } from "@app/servidor/modulo";
import { CONSULTAR_TAREFAS } from "./persistencia.ts";
import type { PortasDaCarga } from "./trabalho.ts";

export const DESCOBRIR = "descobrirClickUp";
type Entrada = {
  workspace: string;
  tipo: "workspace" | "space" | "list";
  externo: string;
  espaco: string;
  nome: string;
};
type Preparo =
  | { situacao: "ignorar" }
  | { situacao: "aguardar"; conexao: Id; segundos: number }
  | { situacao: "revogada"; conexao: Id; geracao: number }
  | { situacao: "catalogo"; conexao: Id; geracao: number; entradas: Entrada[] };

export function trabalhoDaDescoberta(
  portas: PortasDaCarga,
  ids: GeradorDeIds,
  transportar: TransporteClickUp,
): Trabalho<Preparo> & {
  desistir(contexto: Contexto, alvo: { tipo: string; id: Id }): Promise<void>;
} {
  /** Sem trabalho que a termine, a tela ficaria "descobrindo" para sempre. */
  async function abandonar({ banco, titular }: Contexto, id: Id) {
    await banco
      .deleteFrom("clickup_discoveries")
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
  }
  return {
    async desistir(contexto, alvo) {
      if (alvo.tipo === DESCOBRIR) await abandonar(contexto, alvo.id);
    },
    async preparar(alvo, ler) {
      if (alvo.tipo !== DESCOBRIR) return { situacao: "ignorar" };
      const descoberta = await ler(({ banco, titular }) =>
        banco
          .selectFrom("clickup_discoveries")
          .select(["connection_id", "generation"])
          .where("owner_id", "=", titular)
          .where("id", "=", alvo.id)
          .executeTakeFirst(),
      );
      if (!descoberta) return { situacao: "ignorar" };
      const conexao = descoberta.connection_id as Id;
      const resposta: { valor: Preparo; espera: number | null } = {
        valor: { situacao: "ignorar" },
        espera: null,
      };
      await portas.comAcessoDoConector(
        ler,
        { conexao, permissao: CONSULTAR_TAREFAS },
        async (acesso, geracao) => {
          if (geracao !== descoberta.generation) return;
          const pedido = { acesso, transportar, sinal: AbortSignal.timeout(30_000) };
          const receber = <T>(resultado: ResultadoClickUp<T>): T | null => {
            if (resultado.situacao === "limite") resposta.espera = resultado.esperarSegundos ?? 60;
            if (resultado.situacao === "revogada")
              resposta.valor = { situacao: "revogada", conexao, geracao };
            return resultado.situacao === "ok" ? resultado.dados : null;
          };
          const workspaces = receber(await listarWorkspacesClickUp(pedido));
          if (!workspaces) return;
          const entradas: Entrada[] = [];
          for (const workspace of workspaces) {
            entradas.push({
              workspace: workspace.id,
              tipo: "workspace",
              externo: workspace.id,
              espaco: "",
              nome: workspace.nome,
            });
            const espacos = receber(
              await listarEspacosClickUp({ ...pedido, workspace: workspace.id }),
            );
            if (!espacos) return;
            for (const espaco of espacos) {
              entradas.push({
                workspace: workspace.id,
                tipo: "space",
                externo: espaco.id,
                espaco: espaco.id,
                nome: espaco.nome,
              });
              const pastas = receber(await listarPastasClickUp({ ...pedido, espaco: espaco.id }));
              if (!pastas) return;
              const listas = receber(await listarListasClickUp({ ...pedido, espaco: espaco.id }));
              if (!listas) return;
              for (const pasta of pastas) {
                const mais = receber(
                  await listarListasClickUp({ ...pedido, espaco: espaco.id, pasta: pasta.id }),
                );
                if (!mais) return;
                listas.push(...mais);
              }
              for (const lista of listas)
                entradas.push({
                  workspace: workspace.id,
                  tipo: "list",
                  externo: lista.id,
                  espaco: espaco.id,
                  nome: lista.nome,
                });
            }
          }
          resposta.valor = { situacao: "catalogo", conexao, geracao, entradas };
        },
      );
      if (resposta.espera !== null)
        return { situacao: "aguardar", conexao, segundos: resposta.espera };
      return resposta.valor;
    },
    async gravar(contexto, alvo, _acoes, preparado) {
      if (preparado.situacao === "ignorar") return abandonar(contexto, alvo.id);
      if (preparado.situacao === "aguardar") {
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: DESCOBRIR,
          entidade: alvo.id,
          conta: preparado.conexao,
          para: instante(
            new Date(
              Date.parse(contexto.agora) + Math.max(1, preparado.segundos) * 1000,
            ).toISOString(),
          ),
        });
        return;
      }
      if (preparado.situacao === "revogada") {
        await abandonar(contexto, alvo.id);
        await portas.informarRevogacao(contexto, preparado.conexao, preparado.geracao);
        return;
      }
      if (!(await portas.servicoValido(contexto, preparado.conexao)))
        return abandonar(contexto, alvo.id);
      const publicada = await portas.publicarConteudo(
        contexto,
        { conexao: preparado.conexao, permissao: CONSULTAR_TAREFAS, geracao: preparado.geracao },
        async ({ banco, titular, agora }) => {
          const registro = await banco
            .selectFrom("clickup_discoveries")
            .select("id")
            .where("owner_id", "=", titular)
            .where("id", "=", alvo.id)
            .where("generation", "=", preparado.geracao)
            .forUpdate()
            .executeTakeFirst();
          if (!registro) return;
          const anteriores = await banco
            .selectFrom("clickup_catalog")
            .select(["id", "workspace_id", "kind", "external_id", "selected"])
            .where("owner_id", "=", titular)
            .where("connection_id", "=", preparado.conexao)
            .execute();
          const chave = (workspace: string, tipo: string, externo: string) =>
            JSON.stringify([workspace, tipo, externo]);
          const porChave = new Map(
            anteriores.map((linha) => [
              chave(linha.workspace_id, linha.kind, linha.external_id),
              linha,
            ]),
          );
          const entradas = [
            ...new Map(
              preparado.entradas.map((item) => [
                chave(item.workspace, item.tipo, item.externo),
                item,
              ]),
            ).values(),
          ];
          const idsAtuais: string[] = [];
          for (const item of entradas) {
            const anterior = porChave.get(chave(item.workspace, item.tipo, item.externo));
            const pai = porChave.get(chave(item.workspace, "space", item.espaco));
            const id = anterior?.id ?? ids.novo();
            idsAtuais.push(id);
            await banco
              .insertInto("clickup_catalog")
              .values({
                owner_id: titular,
                id,
                connection_id: preparado.conexao,
                workspace_id: item.workspace,
                kind: item.tipo,
                external_id: item.externo,
                space_id: item.espaco,
                name: item.nome,
                selected: anterior?.selected ?? (item.tipo === "list" && Boolean(pai?.selected)),
                changed_at: agora,
                changed_channel: "trabalho",
              })
              .onConflict((c) =>
                c
                  .columns(["owner_id", "connection_id", "workspace_id", "kind", "external_id"])
                  .doUpdateSet({ name: item.nome }),
              )
              .execute();
          }
          let remover = banco
            .deleteFrom("clickup_catalog")
            .where("owner_id", "=", titular)
            .where("connection_id", "=", preparado.conexao);
          if (idsAtuais.length) remover = remover.where("id", "not in", idsAtuais);
          await remover.execute();
          await banco
            .deleteFrom("clickup_discoveries")
            .where("owner_id", "=", titular)
            .where("id", "=", alvo.id)
            .execute();
        },
      );
      if (!publicada) await abandonar(contexto, alvo.id);
    },
  };
}

export function agendarDescoberta(
  contexto: Contexto,
  ids: GeradorDeIds,
  descoberta: Id,
  conexao: Id,
) {
  return agendar(contexto, {
    id: ids.novo(),
    modulo: "clickup",
    tipo: DESCOBRIR,
    entidade: descoberta,
    conta: conexao,
  });
}
