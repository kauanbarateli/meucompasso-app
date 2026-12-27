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
  type TarefaNoQuadro,
} from "../dominio.ts";
import { tarefa } from "./entidade.ts";
import { tarefasComPosicao } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

const recusada = { code: "situacao_invalida", message: "Essa tarefa não pode ser movida." };
/** Uma redistribuição toca no máximo 500 cartões da coluna de destino. */
export const LIMITE_DA_REDISTRIBUICAO = 500;

async function linhasDoQuadro(contexto: Contexto) {
  const linhas = await tarefasComPosicao(contexto)
    .clearSelect()
    .select(["tasks.id", "tasks.status", "tasks.version", "task_positions.position"])
    .execute();
  return linhas.map((linha) => ({ ...linha, id: linha.id as Id }));
}

export function planejarMovimentoDoQuadro(
  linhas: readonly TarefaNoQuadro[],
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

export function criarComandoMoverTarefa(origens?: {
  ler(contexto: Contexto): Promise<{ tarefas: readonly TarefaNoQuadro[]; indisponiveis: boolean }>;
  gravar(contexto: Contexto, posicoes: readonly { id: Id; position: string }[]): Promise<void>;
}): ComandoComImpedimento {
  async function quadro(contexto: Contexto) {
    const pessoais = await linhasDoQuadro(contexto);
    const ids = new Set(pessoais.map(({ id }) => id));
    const resultado = origens ? await origens.ler(contexto) : { tarefas: [], indisponiveis: false };
    const externas = resultado.tarefas.filter(({ id }) => !ids.has(id));
    return {
      pessoais,
      linhas: [...pessoais, ...externas],
      ids,
      indisponiveis: resultado.indisponiveis,
    };
  }
  // O diário e a gravação usam exatamente o mesmo plano, mesmo se a origem mudar entre leituras.
  const preparados = new WeakMap<
    Contexto,
    {
      id: Id;
      quadro: Awaited<ReturnType<typeof quadro>>;
      posicoes: { id: Id; position: string }[] | null;
    }
  >();
  return {
    operacao: "editar",
    soNoAplicativo: true,
    campos: movimentoDaTarefa,
    async tambemMudam(contexto, id, campos) {
      const lido = await quadro(contexto);
      const pedido = (campos as z.infer<typeof movimentoDaTarefa>).board_move;
      if (
        pedido.before_id &&
        lido.indisponiveis &&
        !lido.linhas.some((linha) => linha.id === pedido.before_id)
      )
        throw new Error("A origem da âncora está indisponível. Tente de novo.");
      const posicoes = planejarMovimentoDoQuadro(lido.linhas, id, pedido);
      preparados.set(contexto, { id, quadro: lido, posicoes });
      return (posicoes ?? []).flatMap((posicao) => {
        const anterior = lido.pessoais.find((linha) => linha.id === posicao.id);
        return anterior && anterior.id !== id && anterior.position !== posicao.position
          ? [{ tipo: "tarefa", id: anterior.id, versao: anterior.version }]
          : [];
      });
    },
    conflitosAdicionais(atual, campos) {
      const { source_column, column } = (campos as z.infer<typeof movimentoDaTarefa>).board_move;
      if (source_column === column) return [];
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
      const { linhas, indisponiveis } = await quadro(contexto);
      const pedido = (campos as z.infer<typeof movimentoDaTarefa>).board_move;
      if (
        pedido.before_id &&
        indisponiveis &&
        !linhas.some((linha) => linha.id === pedido.before_id)
      )
        return {
          code: "indisponivel",
          message: "A origem da âncora está indisponível. Tente de novo.",
        };
      const posicoes = planejarMovimentoDoQuadro(linhas, id, pedido);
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
        return atual && { ...atual, campos: { ...atual.campos, board_move: null } };
      },
      async atualizar(contexto, id, alteracao) {
        const pedido = (alteracao.campos as z.infer<typeof movimentoDaTarefa>).board_move;
        const preparado = preparados.get(contexto);
        preparados.delete(contexto);
        const lido = preparado?.id === id ? preparado.quadro : await quadro(contexto);
        const { pessoais, linhas, ids } = lido;
        const atual = pessoais.find((linha) => linha.id === id);
        const situacao =
          atual &&
          (pedido.source_column === pedido.column
            ? atual.status
            : situacaoDoMovimento(atual.status, pedido.column));
        if (!atual || !situacao) throw new Error("Tarefa indisponível durante o movimento.");
        const posicoes =
          preparado?.id === id ? preparado.posicoes : planejarMovimentoDoQuadro(linhas, id, pedido);
        if (!posicoes || posicoes.length > LIMITE_DA_REDISTRIBUICAO)
          throw new Error("Não foi possível reorganizar a coluna.");
        const posicoesPessoais = posicoes.filter((item) => ids.has(item.id));
        const posicoesExternas = posicoes.filter((item) => !ids.has(item.id));
        if (posicoesExternas.length) {
          if (!origens) throw new Error("Origem indisponível para ordenar.");
          await origens.gravar(contexto, posicoesExternas);
        }
        if (posicoesPessoais.length)
          await tabelas(contexto)
            .insertInto("task_positions")
            .values(
              posicoesPessoais.map(({ id, position }) => ({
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
}

export const moverTarefa = criarComandoMoverTarefa();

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
