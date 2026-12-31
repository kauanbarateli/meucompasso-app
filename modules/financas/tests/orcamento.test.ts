/** A regra do orçamento e das metas (MC19-02). */
import type { DiaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  calcularOrcamento,
  gastosPorCategoria,
  porcentagemUsada,
  progressoDaMeta,
  type Soma,
} from "../dominio.ts";

const gastos = (...somas: [Soma["categoria"], number][]) =>
  gastosPorCategoria(
    somas.map(([categoria, valor]) => ({ dia: "2027-03-10" as DiaCivil, categoria, valor })),
    "2027-03-01" as DiaCivil,
    "2027-03-31" as DiaCivil,
  );

describe("o mês contra os limites", () => {
  const limites = { moradia: 90_000, educacao: 60_000, alimentacao: 50_000 };

  it("R$ 1.280 de R$ 2.000 são 64%, com R$ 720 livres", () => {
    const mes = calcularOrcamento(
      limites,
      gastos(["moradia", 60_000], ["educacao", 48_000], ["alimentacao", 20_000]),
    );
    expect([mes.limite, mes.gasto, mes.porcentagem]).toEqual([200_000, 128_000, 64]);
    expect(mes.limite - mes.gasto).toBe(72_000);
    expect(mes.linhas.map((l) => [l.categoria, l.porcentagem])).toEqual([
      ["moradia", 66],
      ["educacao", 80],
      ["alimentacao", 40],
    ]);
  });

  it("categoria sem limite entra no gasto e na porcentagem, sem limite próprio", () => {
    const mes = calcularOrcamento(
      { moradia: 100_000 },
      gastos(["moradia", 40_000], ["lazer", 10_000], [null, 5_000]),
    );
    expect([mes.gasto, mes.porcentagem]).toEqual([55_000, 55]);
    expect(mes.linhas.slice(1)).toEqual([
      { categoria: "lazer", gasto: 10_000, limite: null, porcentagem: null },
      { categoria: null, gasto: 5_000, limite: null, porcentagem: null },
    ]);
  });

  it("sem limite nenhum não há porcentagem", () => {
    expect(calcularOrcamento({}, gastos(["lazer", 100])).porcentagem).toBeNull();
    expect(calcularOrcamento({}, gastos(["lazer", 100])).limite).toBe(0);
  });

  it.each([
    [100_000, 90_000, 112],
    [200_001, 200_000, 101],
    [199_999, 200_000, 99],
    [200_000, 200_000, 100],
    [0, 200_000, 0],
  ])("%i de %i são %i%%", (gasto, limite, porcentagem) => {
    expect(porcentagemUsada(gasto, limite)).toBe(porcentagem);
  });
});

it("a meta soma os aportes e pode passar do alvo", () => {
  expect(progressoDaMeta(100_000, [])).toEqual({ separado: 0, porcentagem: 0 });
  expect(progressoDaMeta(100_000, [80_000, 45_000])).toEqual({
    separado: 125_000,
    porcentagem: 125,
  });
});
