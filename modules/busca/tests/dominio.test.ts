import { describe, expect, it } from "vitest";
import {
  casa,
  destacar,
  ordenar,
  palavrasDe,
  palavrasDoTermo,
  quantidadeDeResultados,
  trecho,
} from "../dominio.ts";

describe("comparar", () => {
  it("ignora acento e maiúscula e casa o começo de cada palavra", () => {
    const termos = palavrasDoTermo("ORÇA revis");
    expect(termos).toEqual(["orca", "revis"]);
    expect(casa(termos, "Revisão do orçamento")).toBe(true);
    expect(casa(termos, "Revisão", "do orçamento")).toBe(true);
    expect(casa(termos, "Orçamento")).toBe(false);
    expect(casa(palavrasDoTermo("çamento"), "Orçamento")).toBe(false);
    expect(casa([], "qualquer")).toBe(false);
  });

  it("pontuação separa palavras e não vira curinga", () => {
    expect(palavrasDoTermo("%_ e-mail")).toEqual(["e", "mail"]);
    expect(palavrasDoTermo("%%%")).toEqual([]);
    expect(palavrasDe("Café café CAFE")).toEqual(["cafe"]);
  });
});

describe("destacar", () => {
  it("mantém os acentos do original, mesmo decomposto", () => {
    expect(destacar("Tipógrafo", ["tipog"])).toEqual([
      { texto: "Tipóg", destaque: true },
      { texto: "rafo", destaque: false },
    ]);
    const decomposto = "Ti\u0301po";
    expect(destacar(decomposto, ["ti"])).toEqual([
      { texto: "Ti\u0301", destaque: true },
      { texto: "po", destaque: false },
    ]);
  });

  it("o trecho é uma janela em volta do achado", () => {
    const texto = `${"antes ".repeat(40)}tipografia ${"depois ".repeat(40)}`;
    const partes = trecho(texto, ["tipo"]);
    const inteiro = partes.map((parte) => parte.texto).join("");
    expect(inteiro.startsWith("…")).toBe(true);
    expect(inteiro.endsWith("…")).toBe(true);
    expect(inteiro.length).toBeLessThan(125);
    expect(partes).toContainEqual({ texto: "tipo", destaque: true });
    expect(trecho("", ["tipo"])).toEqual([]);
  });
});

describe("ordem e contagem", () => {
  const item = (id: string, titulo: string, texto: string, mudadoEm: string) => ({
    id,
    titulo,
    texto,
    origem: null,
    mudadoEm,
  });

  it("título antes do texto, e o mais novo antes", () => {
    const itens = [
      item("1", "Outro", "campanha", "2026-03-03T00:00:00Z"),
      item("2", "Campanha velha", "", "2026-03-01T00:00:00Z"),
      item("3", "Campanha nova", "", "2026-03-02T00:00:00Z"),
      item("4", "Nada", "", "2026-03-04T00:00:00Z"),
    ];
    expect(ordenar(itens, ["campanha"]).map(({ id }) => id)).toEqual(["3", "2", "1"]);
  });

  it("desempata registros alterados no mesmo instante pelo identificador decrescente", () => {
    const instante = "2026-03-01T00:00:00Z";
    const itens = [
      item("a", "Campanha", "", instante),
      item("c", "Campanha", "", instante),
      item("b", "Campanha", "", instante),
    ];
    expect(ordenar(itens, ["campanha"]).map(({ id }) => id)).toEqual(["c", "b", "a"]);
  });

  it("diz a quantidade em palavras", () => {
    expect(quantidadeDeResultados(0, false)).toBe("Nada encontrado");
    expect(quantidadeDeResultados(1, false)).toBe("1 resultado");
    expect(quantidadeDeResultados(7, true)).toBe("7 resultados ou mais");
  });
});

it("campos declarados como dinheiro não entram no texto pesquisável", () => {
  const item = {
    id: "sintetico",
    titulo: "Lançamento",
    texto: "",
    origem: null,
    mudadoEm: "2026-01-01",
    campos: [
      { tipo: "texto" as const, valor: "Despesa sintética" },
      { tipo: "dinheiro" as const, valor: 987654321 },
    ],
  };
  expect(ordenar([item], ["987654321"])).toEqual([]);
  expect(ordenar([item], ["despesa"])).toHaveLength(1);
});
