/** A cidade em português, a diferença de agora e a busca que não depende de acento. */
import { fuso, instante } from "@app/base/tempo";
import { expect, it } from "vitest";
import { buscarFusos, rotuloDoFuso } from "../lib/cidades.ts";

const JANEIRO = instante("2026-01-15T12:00:00Z");
const JULHO = instante("2026-07-15T12:00:00Z");
const REGIOES = ["America/Sao_Paulo", "Europe/Lisbon", "Asia/Tokyo", "America/Belem"].map(fuso);

it("escreve a cidade em português e a diferença do dia pedido", () => {
  expect(rotuloDoFuso(fuso("America/Sao_Paulo"), JANEIRO)).toBe("São Paulo (UTC−3)");
  expect(rotuloDoFuso(fuso("Europe/Lisbon"), JANEIRO)).toBe("Lisboa (UTC+0)");
  expect(rotuloDoFuso(fuso("Europe/Lisbon"), JULHO)).toBe("Lisboa (UTC+1)");
});

it("acha sem acento, sem maiúscula e pelo nome em inglês", () => {
  const achados = (termo: string) => buscarFusos(termo, REGIOES, JANEIRO).map(({ fuso }) => fuso);
  expect(achados("belem")).toEqual(["America/Belem"]);
  expect(achados("TOQUIO")).toEqual(["Asia/Tokyo"]);
  expect(achados("lisbon")).toEqual(["Europe/Lisbon"]);
  expect(achados("são p")).toEqual(["America/Sao_Paulo"]);
  expect(achados("atlântida")).toEqual([]);
});

it("sem nada escrito, lista tudo com o Brasil primeiro", () => {
  expect(buscarFusos("", REGIOES, JANEIRO).map(({ fuso }) => fuso)).toEqual([
    "America/Belem",
    "America/Sao_Paulo",
    "Europe/Lisbon",
    "Asia/Tokyo",
  ]);
});

it("fora do Brasil, a ordem é a do nome em português", () => {
  const regioes = ["Europe/Lisbon", "Europe/Stockholm"].map(fuso);

  // Em inglês seria "Lisbon" antes de "Stockholm"; em português, "Estocolmo" vem primeiro.
  expect(buscarFusos("", regioes, JANEIRO).map(({ fuso }) => fuso)).toEqual([
    "Europe/Stockholm",
    "Europe/Lisbon",
  ]);
});

it("o fuso já escolhido aparece mesmo quando ficaria fora do corte", () => {
  const manter = fuso("Europe/Lisbon");
  const lista = buscarFusos("", REGIOES, JANEIRO, { limite: 2, manter });

  expect(lista.map(({ fuso }) => fuso)).toEqual([
    "Europe/Lisbon",
    "America/Belem",
    "America/Sao_Paulo",
  ]);
  // Procurando outra coisa, a lista é a da procura.
  expect(buscarFusos("toquio", REGIOES, JANEIRO, { manter })).toHaveLength(1);
});
