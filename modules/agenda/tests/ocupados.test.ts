/** Os horários tomados, no relógio da conta. Só dados sintéticos. */
import { diaCivil, fuso } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { periodosOcupados } from "../dominio.ts";

const zona = fuso("America/Sao_Paulo");
const de = diaCivil("2027-01-31");
const ate = diaCivil("2027-02-02");
const periodos = (...intervalos: [string, string][]) =>
  periodosOcupados(
    intervalos.map(([starts_at, ends_at]) => ({ starts_at, ends_at })),
    zona,
    de,
    ate,
  );

describe("horários tomados", () => {
  it("parte o que atravessa a meia-noite e a virada do mês", () => {
    // 23h de 31/01 à 1h de 01/02, em São Paulo.
    expect(periodos(["2027-02-01T02:00:00Z", "2027-02-01T04:00:00Z"])).toEqual([
      { data: "2027-01-31", inicio: 23 * 60, fim: 24 * 60 },
      { data: "2027-02-01", inicio: 0, fim: 60 },
    ]);
  });

  it("deixa de fora o que cai antes ou depois dos dias pedidos, e ordena", () => {
    expect(
      periodos(
        ["2027-02-02T13:00:00Z", "2027-02-02T14:00:00Z"],
        ["2027-02-01T13:00:00Z", "2027-02-01T14:30:00Z"],
        ["2027-02-01T01:00:00Z", "2027-02-01T03:00:00Z"],
        ["2027-01-30T13:00:00Z", "2027-01-30T14:00:00Z"],
      ),
    ).toEqual([
      { data: "2027-01-31", inicio: 22 * 60, fim: 24 * 60 },
      { data: "2027-02-01", inicio: 10 * 60, fim: 11 * 60 + 30 },
    ]);
  });
});
