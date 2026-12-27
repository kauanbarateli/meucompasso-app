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

export const moverTarefa: ComandoComImpedimento = {
  operacao: "editar",
  // O pedido também escolhe a posição na apresentação pessoal do aplicativo.
  soNoAplicativo: true,
  campos: movimentoDaTarefa,
  async impedimento(contexto, id) {
    const atual = await tarefa.ler(contexto, id);
    return atual?.campos.status === "cancelled" ? recusada : null;
  },
  entidade: {
    ...tarefa,
    async ler(contexto, id) {
      const atual = await tarefa.ler(contexto, id);
      // A preferência é um pedido de movimento. Nenhum cartão guarda o campo do pedido.
      return atual && { ...atual, campos: { board_move: null } };
    },
    async atualizar(contexto, id, alteracao) {
      const { source_column, column, before_id } = (
        alteracao.campos as z.infer<typeof movimentoDaTarefa>
      ).board_move;
      const lidas = await tarefasComPosicao(contexto)
        .clearSelect()
        .select(["tasks.id", "tasks.status", "task_positions.position"])
        .execute();
      const linhas = lidas.map((linha) => ({ ...linha, id: linha.id as Id }));
      const atual = linhas.find((linha) => linha.id === id);
      const situacao =
        atual &&
        (source_column === column ? atual.status : situacaoDoMovimento(atual.status, column));
      if (!atual || !situacao) throw new Error("Tarefa indisponível durante o movimento.");

      const posicoes = planejarOrdemNoQuadro(linhas, id, {
        coluna: source_column === column ? (colunaDoQuadro(atual.status) ?? column) : column,
        antesDe: before_id as Id | null,
      });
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
