import { describe, expect, it } from "vitest";
import { type Fuso, fuso, instante, nomeDoFuso, opcoesDeFuso } from "../tempo.ts";

const JANEIRO = instante("2026-01-15T12:00:00Z");
const JULHO = instante("2026-07-15T12:00:00Z");

describe("nome do fuso em linguagem de gente", () => {
  it.each([
    ["America/Manaus", "Manaus (GMT−4)"],
    ["America/Sao_Paulo", "São Paulo (GMT−3)"],
    ["America/Belem", "Belém (GMT−3)"],
    ["America/Cuiaba", "Cuiabá (GMT−4)"],
    ["America/Maceio", "Maceió (GMT−3)"],
    ["America/Santarem", "Santarém (GMT−3)"],
    ["America/Araguaina", "Araguaína (GMT−3)"],
    ["America/Eirunepe", "Eirunepé (GMT−5)"],
    ["America/Noronha", "Fernando de Noronha (GMT−2)"],
    ["America/Bahia", "Salvador (GMT−3)"],
    ["America/Rio_Branco", "Rio Branco (GMT−5)"],
  ])("%s, no Brasil, leva o acento certo", (regiao, nome) => {
    expect(nomeDoFuso(fuso(regiao), JANEIRO)).toBe(nome);
  });

  it.each([
    ["America/Argentina/Buenos_Aires", "Buenos Aires (GMT−3)"],
    ["Asia/Kolkata", "Kolkata (GMT+5:30)"],
    ["America/St_Johns", "St Johns (GMT−3:30)"],
  ])("%s, fora dele, sai do identificador", (regiao, nome) => {
    expect(nomeDoFuso(fuso(regiao), JANEIRO)).toBe(nome);
  });

  it("a diferença é a do instante pedido", () => {
    const lisboa = fuso("Europe/Lisbon");
    expect(nomeDoFuso(lisboa, JANEIRO)).toBe("Lisbon (GMT+0)");
    expect(nomeDoFuso(lisboa, JULHO)).toBe("Lisbon (GMT+1)");
  });

  it("a lista traz o Brasil primeiro, pelo nome, e não muda o valor guardado", () => {
    const regioes = ["Europe/Lisbon", "America/Sao_Paulo", "Africa/Cairo", "America/Belem"];

    expect(opcoesDeFuso(regioes as Fuso[], JANEIRO)).toEqual([
      { fuso: "America/Belem", nome: "Belém (GMT−3)" },
      { fuso: "America/Sao_Paulo", nome: "São Paulo (GMT−3)" },
      { fuso: "Africa/Cairo", nome: "Cairo (GMT+2)" },
      { fuso: "Europe/Lisbon", nome: "Lisbon (GMT+0)" },
    ]);
  });
});
