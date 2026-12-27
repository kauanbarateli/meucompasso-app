import { camposDoDestino } from "@app/captura/interface";
import { expect, it } from "vitest";
import { DESTINOS_NA_TELA } from "../../web/telas/destinos-na-tela.ts";
import { DESTINOS_DA_CAPTURA } from "../pacote/destinos-da-captura.ts";

const comparavel = (destinos: typeof DESTINOS_DA_CAPTURA) =>
  destinos.map((destino) => ({
    ...destino,
    campos: destino.campos.map(({ inicial, ...campo }) => ({
      ...campo,
      inicial: inicial?.("Primeira linha\nsegunda"),
    })),
  }));

it("o livro que o serviço recusaria não sai do aparelho", () => {
  const livro = DESTINOS_DA_CAPTURA.find(({ tipo }) => tipo === "livro");
  if (!livro) throw new Error("Falta o destino Livro.");
  const valores = { title: "Livro sintético", page_count: "100", initial_page: "200" };

  expect(camposDoDestino(livro, valores)).toEqual({
    nome: "initial_page",
    erro: "A página não pode passar do total do livro.",
  });
  expect(camposDoDestino(livro, { ...valores, page_count: "0", initial_page: "" })).toMatchObject({
    nome: "page_count",
  });
  expect(camposDoDestino(livro, { ...valores, initial_page: "100" })).toHaveProperty("campos");
});

it("o app e a Web apresentam os mesmos destinos da captura", () => {
  expect(comparavel(DESTINOS_DA_CAPTURA)).toEqual(comparavel(DESTINOS_NA_TELA));
});
