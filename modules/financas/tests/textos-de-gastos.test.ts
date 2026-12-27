import { formatarReais } from "@app/base/dinheiro";
import type { DiaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { gastosDoPeriodo, type Periodo } from "../dominio.ts";
import { fraseDaComparacao, fraseDoTotal, porcentagemEscrita } from "../lib/textos-de-gastos.ts";

const frases = (periodo: Periodo, hoje: string, somas: [string, number][]) => {
  const gastos = gastosDoPeriodo(
    periodo,
    hoje as DiaCivil,
    somas.map(([dia, valor]) => ({ dia: dia as DiaCivil, categoria: null, valor })),
  );
  return [fraseDoTotal(periodo, gastos), fraseDaComparacao(periodo, gastos)];
};

describe("os gastos em palavras", () => {
  it("a semana diz o total e a diferença", () => {
    expect(
      frases("semana", "2027-03-16", [
        ["2027-03-10", 61_000],
        ["2027-03-09", 7_000],
      ]),
    ).toEqual([
      `${formatarReais(61_000)} gastos nos últimos 7 dias.`,
      `${formatarReais(54_000)} a mais que nos 7 dias anteriores.`,
    ]);
  });

  it("o mês diz o trecho comparado, também quando o anterior é mais curto", () => {
    expect(
      frases("mes", "2027-03-31", [
        ["2027-03-31", 100],
        ["2027-02-01", 300],
      ]),
    ).toEqual([
      `${formatarReais(100)} gastos em março.`,
      `De 1 a 28 de março, contra 1 a 28 de fevereiro: ${formatarReais(300)} a menos.`,
    ]);
    expect(frases("mes", "2027-03-01", [["2027-03-01", 100]])[1]).toBe(
      `Em 1 de março, contra 1 de fevereiro: ${formatarReais(100)} a mais.`,
    );
  });

  it("igual se diz, e sem gasto nos dois não há comparação", () => {
    expect(
      frases("semana", "2027-03-16", [
        ["2027-03-16", 500],
        ["2027-03-09", 500],
      ])[1],
    ).toBe("O mesmo que nos 7 dias anteriores.");
    expect(frases("mes", "2027-03-16", [])).toEqual(["Nenhum gasto neste período.", null]);
  });

  it("quem tem valor não aparece como zero", () => {
    expect(porcentagemEscrita(0)).toBe("menos de 1%");
  });
});
