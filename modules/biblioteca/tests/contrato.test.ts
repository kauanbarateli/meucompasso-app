import { expect, it } from "vitest";
import { correcaoDeLeitura, novoLivro, novoRegistroDeLeitura } from "../contrato.ts";

const livro = {
  title: "Livro sintético",
  author: null,
  edition: null,
  page_count: null,
  initial_page: 84,
};
const registro = {
  work_id: "01960000-0000-7000-8000-000000000001",
  page: null,
  minutes: 20,
  confirmed_rewind: false,
};

it("valida o livro com página inicial e total opcional", () => {
  expect(novoLivro.safeParse(livro).success).toBe(true);
  expect(novoLivro.safeParse({ ...livro, page_count: 0 }).success).toBe(false);
  expect(novoLivro.safeParse({ ...livro, title: "   " }).success).toBe(false);
});

it("aceita cada medida de leitura separadamente ou as duas, e exige medida e confirmação explícita", () => {
  for (const entrada of [
    registro,
    { ...registro, page: 0 },
    { ...registro, page: 84, minutes: null },
  ]) {
    expect(novoRegistroDeLeitura.safeParse(entrada).success).toBe(true);
  }
  expect(novoRegistroDeLeitura.safeParse({ ...registro, minutes: null }).success).toBe(false);
  expect(
    novoRegistroDeLeitura.safeParse({ ...registro, confirmed_rewind: undefined }).success,
  ).toBe(false);
  expect(correcaoDeLeitura.safeParse({ confirmed_rewind: true }).success).toBe(false);
});
