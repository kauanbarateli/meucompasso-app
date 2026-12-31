import { identificador } from "@app/base/identificadores";
import { describe, expect, it } from "vitest";
import {
  ordenarColunaDoQuadro,
  planejarOrdemNoQuadro,
  situacaoDoMovimento,
  type TarefaNoQuadro,
} from "../dominio.ts";

const id = (fim: string) => identificador(`01000000-0000-7000-8000-00000000000${fim}`);
const linha = (fim: string, position?: string): TarefaNoQuadro => ({
  id: id(fim),
  status: "open",
  ...(position && { position }),
});

describe("ordem do Quadro", () => {
  it("ordena tarefas antigas pelo identificador e desempata a posição pelo mesmo identificador", () => {
    const mesma = "01000000000070008000000000000003";
    const linhas = [linha("4", mesma), linha("3", mesma), linha("2"), linha("1")];
    expect(ordenarColunaDoQuadro(linhas, "open").map(({ id }) => id)).toEqual([
      id("1"),
      id("2"),
      id("3"),
      id("4"),
    ]);
  });

  it("insere entre tarefas sem posição, gravando só o cartão movido", () => {
    const linhas = [linha("1"), linha("6"), linha("8")];
    const plano = planejarOrdemNoQuadro(linhas, id("8"), { coluna: "open", antesDe: id("6") });
    expect(plano.map(({ id }) => id)).toEqual([id("8")]);
    const ordenadas = linhas.map((tarefa) => ({
      ...tarefa,
      ...plano.find((alterada) => alterada.id === tarefa.id),
    }));
    expect(ordenarColunaDoQuadro(ordenadas, "open").map(({ id }) => id)).toEqual([
      id("1"),
      id("8"),
      id("6"),
    ]);
  });

  it("acrescenta cartões com um passo inteiro, sem redistribuir os anteriores", () => {
    const linhas: TarefaNoQuadro[] = [];
    const posicoes: bigint[] = [];
    for (const fim of ["1", "2", "3", "4", "5", "6", "7", "8"]) {
      const plano = planejarOrdemNoQuadro(linhas, id(fim), { coluna: "open", antesDe: null });
      expect(plano).toHaveLength(1);
      const position = plano[0]?.position;
      if (!position) throw new Error("A posição do cartão não foi planejada.");
      posicoes.push(BigInt(`0x${position}`));
      linhas.push(linha(fim, position));
    }
    const [primeira, segunda] = posicoes;
    if (primeira === undefined || segunda === undefined) throw new Error("Faltam posições.");
    const passo = segunda - primeira;
    expect(passo).toBeGreaterThan(0n);
    for (let i = 2; i < posicoes.length; i++) {
      const atual = posicoes[i];
      const anterior = posicoes[i - 1];
      if (atual === undefined || anterior === undefined) throw new Error("Faltam posições.");
      expect(atual - anterior).toBe(passo);
    }
  });

  it("redistribui só a coluna de destino se não houver espaço entre as chaves", () => {
    const linhas = [
      linha("1", "00000000000000000000000000000010"),
      linha("2", "00000000000000000000000000000011"),
      { id: id("4"), status: "done" as const },
    ];
    const plano = planejarOrdemNoQuadro(linhas, id("3"), { coluna: "open", antesDe: id("2") });
    expect(plano.map(({ id }) => id)).toEqual([id("1"), id("3"), id("2")]);
    expect(new Set(plano.map(({ position }) => position)).size).toBe(3);
  });

  it("mantém a pausa ao reordenar, permite mudar entre as colunas e recusa canceladas", () => {
    expect(situacaoDoMovimento("paused", "in_progress")).toBe("paused");
    expect(situacaoDoMovimento("done", "in_progress")).toBe("in_progress");
    expect(situacaoDoMovimento("in_progress", "open")).toBe("open");
    expect(situacaoDoMovimento("cancelled", "done")).toBeNull();
  });
});
