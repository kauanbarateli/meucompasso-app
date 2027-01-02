/** A regra dos gastos por período: janelas, soma, comparação, categorias e escala (MC19-01). */
import type { DiaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { degrauDaEscala, gastosDoPeriodo, janelasDeGasto, type Soma } from "../dominio.ts";

const dia = (texto: string) => texto as DiaCivil;
const soma = (quando: string, valor: number, categoria: Soma["categoria"] = null): Soma => ({
  dia: dia(quando),
  categoria,
  valor,
});

describe("as janelas", () => {
  it("a semana são os sete dias com hoje, contra os sete anteriores, mesmo virando o mês", () => {
    expect(janelasDeGasto("semana", dia("2027-03-03"))).toEqual({
      de: "2027-02-25",
      ate: "2027-03-03",
      anteriorDe: "2027-02-18",
      diasAnteriores: 7,
      comparaveis: 7,
    });
  });

  it.each([
    ["2027-03-16", "2027-02-01", 16],
    ["2027-03-31", "2027-02-01", 28],
    ["2028-03-31", "2028-02-01", 29],
    ["2027-04-30", "2027-03-01", 30],
    ["2027-02-28", "2027-01-01", 28],
    ["2027-01-05", "2026-12-01", 5],
  ])("em %s o mês compara o que existe nos dois", (hoje, anteriorDe, comparaveis) => {
    expect(janelasDeGasto("mes", dia(hoje))).toMatchObject({ anteriorDe, comparaveis });
  });
});

describe("a soma", () => {
  const somas = [
    soma("2027-03-02", 999),
    soma("2027-03-03", 4_000),
    soma("2027-03-09", 3_000),
    soma("2027-03-10", 60_000, "moradia"),
    soma("2027-03-16", 700, "lazer"),
    soma("2027-03-16", 300),
  ];

  it("a semana do exemplo: R$ 610 e R$ 540 a mais", () => {
    const gastos = gastosDoPeriodo("semana", dia("2027-03-16"), somas);
    expect(gastos.total).toBe(61_000);
    expect(gastos.comparacao).toMatchObject({ atual: 61_000, anterior: 7_000 });
    expect(gastos.dias).toHaveLength(7);
    expect(gastos.dias.at(-1)).toEqual({
      dia: "2027-03-16",
      gasto: 1_000,
      acumulado: 61_000,
      anterior: { dia: "2027-03-09", gasto: 3_000, acumulado: 7_000 },
    });
  });

  it("os dias, o total e as categorias dizem o mesmo número", () => {
    for (const periodo of ["semana", "mes"] as const) {
      const gastos = gastosDoPeriodo(periodo, dia("2027-03-16"), somas);
      const somar = (valores: number[]) => valores.reduce((a, b) => a + b, 0);
      expect(somar(gastos.dias.map((d) => d.gasto))).toBe(gastos.total);
      expect(gastos.dias.at(-1)?.acumulado).toBe(gastos.total);
      expect(somar(gastos.categorias.map((c) => c.valor))).toBe(gastos.total);
      expect(somar(gastos.categorias.map((c) => c.porcentagem))).toBe(100);
    }
  });

  it("em 31 de março o total é do mês inteiro, e a comparação para no fim de fevereiro", () => {
    const gastos = gastosDoPeriodo("mes", dia("2027-03-31"), [
      soma("2027-02-28", 100),
      soma("2027-03-28", 200),
      soma("2027-03-31", 5_000),
    ]);
    expect(gastos.total).toBe(5_200);
    expect(gastos.comparacao).toEqual({
      ate: "2027-03-28",
      atual: 200,
      anteriorDe: "2027-02-01",
      anteriorAte: "2027-02-28",
      anterior: 100,
    });
    expect(gastos.dias.slice(27, 29).map((d) => d.anterior?.dia ?? null)).toEqual([
      "2027-02-28",
      null,
    ]);
  });

  it("sem gasto, é zero e não há categoria", () => {
    const gastos = gastosDoPeriodo("mes", dia("2027-03-16"), []);
    expect(gastos.total).toBe(0);
    expect(gastos.categorias).toEqual([]);
    expect(gastos.dias.every((d) => d.gasto === 0 && d.acumulado === 0)).toBe(true);
  });

  it("da maior para a menor, e as porcentagens fecham em 100", () => {
    const { categorias } = gastosDoPeriodo("mes", dia("2027-03-16"), [
      soma("2027-03-01", 100, "saude"),
      soma("2027-03-01", 100),
      soma("2027-03-01", 100, "lazer"),
    ]);
    expect(categorias.map((c) => [c.categoria, c.porcentagem])).toEqual([
      ["lazer", 34],
      ["saude", 33],
      [null, 33],
    ]);
  });
});

it.each([
  [61_000, 25_000],
  [128_000, 50_000],
  [300, 100],
  [0, 100],
  [2_999_999_997, 1_000_000_000],
])("a escala de %i sobe de %i em três degraus", (maximo, degrau) => {
  expect(degrauDaEscala(maximo)).toBe(degrau);
});
