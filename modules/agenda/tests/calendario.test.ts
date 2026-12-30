import { diaCivil } from "@app/base/tempo";
import { expect, it } from "vitest";
import { diasDoMes, feriadoNacional, mudarMes } from "../lib/calendario.ts";

it("o mês fecha as semanas de segunda a domingo, inclusive na virada do ano", () => {
  const dias = diasDoMes(diaCivil("2026-01-17"));
  expect(dias[0]).toBe("2025-12-29");
  expect(dias.at(-1)).toBe("2026-02-01");
  expect(diasDoMes(diaCivil("2026-03-14"))).toHaveLength(42);
  expect(diasDoMes(diaCivil("2021-02-15"))).toHaveLength(28);
});
it("ao mudar de mês, limita o dia ao último válido e conserva o ano correto", () => {
  expect(mudarMes(diaCivil("2024-03-31"), -1)).toBe("2024-02-29");
  expect(mudarMes(diaCivil("2026-01-31"), 1)).toBe("2026-02-28");
  expect(mudarMes(diaCivil("2026-12-31"), 1)).toBe("2027-01-31");
});
it("marca os feriados nacionais sem misturar pontos facultativos", () => {
  for (const data of ["2024-03-29", "2025-04-18", "2026-04-03", "2027-03-26", "2038-04-23"]) {
    expect(feriadoNacional(diaCivil(data))).toBe("Paixão de Cristo");
  }
  for (const data of [
    "01-01",
    "04-21",
    "05-01",
    "09-07",
    "10-12",
    "11-02",
    "11-15",
    "11-20",
    "12-25",
  ])
    expect(feriadoNacional(diaCivil(`2026-${data}`))).toBeTruthy();
  for (const data of ["2023-11-20", "2026-02-17", "2026-04-05", "2026-06-04"])
    expect(feriadoNacional(diaCivil(data))).toBeUndefined();
});
