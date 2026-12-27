import type { Id } from "@app/base/identificadores";
import type { ComandoComImpedimento, Contexto } from "@app/servidor/modulo";
import type { z } from "zod";
import { movimentoDaTarefa } from "../contrato.ts";
import {
  COLUNAS_DO_QUADRO,
  colunaDoQuadro,
  ordenarColunaDoQuadro,
  planejarOrdemNoQuadro,
  situacaoDoMovimento,
} from "../dominio.ts";
import { tarefa } from "./entidade.ts";
import { tarefasComPosicao } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

const recusada = { code: "situacao_invalida", message: "Essa tarefa não pode ser movida." };
/** Uma redistribuição toca no máximo 500 cartões da coluna de destino. */
const LIMITE_DA_REDISTRIBUICAO = 500;

async function linhasDoQuadro(contexto: Contexto) {
  const linhas = await tarefasComPosicao(contexto)
    .clearSelect()
    .select(["tasks.id", "tasks.status", "tasks.version", "task_positions.position"])
    .execute();
  return linhas.map((linha) => ({ ...linha, id: linha.id as Id }));
}

function planejar(
  linhas: Awaited<ReturnType<typeof linhasDoQuadro>>,
  id: Id,
  pedido: z.infer<typeof movimentoDaTarefa>["board_move"],
) {
  const atual = linhas.find((linha) => linha.id === id);
  if (!atual) return null;
  return planejarOrdemNoQuadro(linhas, id, {
    coluna:
      pedido.source_column === pedido.column
        ? (colunaDoQuadro(atual.status) ?? pedido.column)
        : pedido.column,
    antesDe: pedido.before_id as Id | null,
  });
}

export const moverTarefa: ComandoComImpedimento = {
  operacao: "editar",
  // O pedido também escolhe a posição na apresentação pessoal do aplicativo.
  soNoAplicativo: true,
  campos: movimentoDaTarefa,
  async tambemMudam(contexto, id, campos) {
    const linhas = await linhasDoQuadro(contexto);
    const pedido = (campos as z.infer<typeof movimentoDaTarefa>).board_move;
    const posicoes = planejar(linhas, id, pedido) ?? [];
    return posicoes.flatMap((posicao) => {
      const anterior = linhas.find((linha) => linha.id === posicao.id);
      return anterior && anterior.id !== id && anterior.position !== posicao.position
        ? [{ tipo: "tarefa", id: anterior.id, versao: anterior.version }]
        : [];
    });
  },
  conflitosAdicionais(atual, campos) {
    const { source_column, column } = (campos as z.infer<typeof movimentoDaTarefa>).board_move;
    const status = atual.campos.status;
    if (status !== "open" && status !== "in_progress" && status !== "paused" && status !== "done")
      return [];
    const coluna = colunaDoQuadro(status);
    return coluna !== source_column && coluna !== column
      ? [{ field: "board_move", current: null }]
      : [];
  },
  async impedimento(contexto, id, campos) {
    const atual = await tarefa.ler(contexto, id);
    if (atual?.campos.status === "cancelled") return recusada;
    const linhas = await linhasDoQuadro(contexto);
    const pedido = (campos as z.infer<typeof movimentoDaTarefa>).board_move;
    const posicoes = planejar(linhas, id, pedido);
    if (posicoes && posicoes.length > LIMITE_DA_REDISTRIBUICAO)
      return {
        code: "limite_redistribuicao",
        message: "Esta coluna tem cartões demais para reorganizar de uma vez.",
      };
    return null;
  },
  entidade: {
    ...tarefa,
    async ler(contexto, id) {
      const atual = await tarefa.ler(contexto, id);
      // A preferência é um pedido de movimento. Nenhum cartão guarda o campo do pedido.
      return atual && { ...atual, campos: { ...atual.campos, board_move: null } };
    },
    async atualizar(contexto, id, alteracao) {
      const { source_column, column, before_id } = (
        alteracao.campos as z.infer<typeof movimentoDaTarefa>
      ).board_move;
      const linhas = await linhasDoQuadro(contexto);
      const atual = linhas.find((linha) => linha.id === id);
      const situacao =
        atual &&
        (source_column === column ? atual.status : situacaoDoMovimento(atual.status, column));
      if (!atual || !situacao) throw new Error("Tarefa indisponível durante o movimento.");

      const posicoes = planejar(linhas, id, { source_column, column, before_id });
      if (!posicoes || posicoes.length > LIMITE_DA_REDISTRIBUICAO)
        throw new Error("Não foi possível reorganizar a coluna.");
      await tabelas(contexto)
        .insertInto("task_positions")
        .values(
          posicoes.map(({ id, position }) => ({
            owner_id: contexto.titular,
            task_id: id,
            position,
          })),
        )
        .onConflict((conflito) =>
          conflito.columns(["owner_id", "task_id"]).doUpdateSet((e) => ({
            position: e.ref("excluded.position"),
            version: e("task_positions.version", "+", 1),
          })),
        )
        .execute();

      if (situacao !== atual.status) {
        await tarefa.atualizar(contexto, id, { ...alteracao, campos: { status: situacao } });
      } else {
        await tabelas(contexto)
          .updateTable("tasks")
          .set({ version: alteracao.versao })
          .where("owner_id", "=", contexto.titular)
          .where("id", "=", id)
          .execute();
      }
    },
  },
};

export async function exportarTarefas(contexto: Contexto) {
  const linhas = await tarefasComPosicao(contexto, "todas")
    .select("tasks.deleted_at")
    .orderBy("tasks.id")
    .execute();
  // A ordem exportada inclui tarefas ainda recuperáveis, e a posição interna não sai.
  const dadosDeOrdem = linhas.map(({ id, status, position }) => ({
    id: id as Id,
    status,
    position,
  }));
  const canceladas = dadosDeOrdem.filter(({ status }) => status === "cancelled");
  const grupos = [
    ...COLUNAS_DO_QUADRO.map((coluna) => ordenarColunaDoQuadro(dadosDeOrdem, coluna)),
    ordenarColunaDoQuadro(
      canceladas.map((tarefa) => ({ ...tarefa, status: "open" as const })),
      "open",
    ),
  ];
  const posicoes = grupos.flatMap((grupo) =>
    grupo.flatMap(({ id, position }, i) => (position ? [{ task_id: id, order: i + 1 }] : [])),
  );
  return {
    tarefas: linhas.map(({ position: _chave, ...tarefa }) => tarefa),
    ...(posicoes.length && { posicoes }),
  };
}
