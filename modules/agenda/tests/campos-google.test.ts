import { fuso } from "@app/base/tempo";
import { expect, it } from "vitest";
import { fimExclusivo, mostrarCampoGoogle, ultimoDiaIncluido } from "../lib/campos-google.ts";

it("converte o último dia inclusivo e o fim exclusivo sem mudar o dia", () => {
  expect(fimExclusivo("2026-12-31")).toBe("2027-01-01");
  expect(ultimoDiaIncluido("2027-01-01")).toBe("2026-12-31");
  expect(mostrarCampoGoogle("end", "2027-01-01", fuso("America/Sao_Paulo"))).toBe("31/12/2026");
});
it("mostra o horário no fuso da pessoa e dia inteiro como escolha legível", () => {
  expect(mostrarCampoGoogle("start", "2026-12-30T14:00:00Z", fuso("America/Sao_Paulo"))).toContain(
    "11:00",
  );
  expect(mostrarCampoGoogle("all_day", "true", fuso("UTC"))).toBe("Sim");
  expect(mostrarCampoGoogle("all_day", "false", fuso("UTC"))).toBe("Não");
});
