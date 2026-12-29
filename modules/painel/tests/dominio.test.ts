import { fuso, instante, instanteDaParede } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { montarCabecalho } from "../dominio.ts";

const regiao = fuso("America/Sao_Paulo");

describe("saudação e data do Painel", () => {
  it.each([
    ["04:59", "Boa noite, Clara."],
    ["05:00", "Bom dia, Clara."],
    ["11:59", "Bom dia, Clara."],
    ["12:00", "Boa tarde, Clara."],
    ["17:59", "Boa tarde, Clara."],
    ["18:00", "Boa noite, Clara."],
  ])("às %s usa %s", (hora, saudacao) => {
    const agora = instanteDaParede(`2027-03-16T${hora}`, regiao);
    if (!agora) throw new Error("Instante inválido no teste");
    expect(montarCabecalho({ agora, fuso: regiao, nome: "  Clara Sintética  " }).saudacao).toBe(
      saudacao,
    );
  });
  it("não deixa vírgula para nome vazio", () => {
    const agora = instante("2027-03-16T12:00:00Z");
    for (const nome of ["", "   "])
      expect(montarCabecalho({ agora, fuso: regiao, nome }).saudacao).toBe("Bom dia.");
  });
  it("usa a data civil do fuso da conta", () => {
    const agora = instante("2027-03-16T02:30:00Z");
    expect(montarCabecalho({ agora, fuso: regiao, nome: "" }).data).toContain(
      "15 de março de 2027",
    );
    expect(montarCabecalho({ agora, fuso: fuso("Asia/Tokyo"), nome: "" }).data).toContain(
      "16 de março de 2027",
    );
  });
});

it("o nome que a pessoa prefere vai inteiro", () => {
  const agora = instante("2026-03-16T12:00:00Z");
  expect(
    montarCabecalho({ agora, fuso: fuso("UTC"), nome: "Dona Sintética", inteiro: true }).saudacao,
  ).toBe("Boa tarde, Dona Sintética.");
});
