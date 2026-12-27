import { expect, it } from "vitest";
import {
  montarProgressoDeLeitura,
  montarSemanaDeLeitura,
  obraDaLeituraAtual,
  recusaDoRegistro,
} from "../dominio.ts";

it("mostra 35% ao ler 84 páginas de 240", () => {
  expect(
    montarProgressoDeLeitura({
      total: 240,
      registros: [
        {
          dia: "2026-03-16",
          criadoEm: "2026-03-16T10:00:00.000Z",
          id: "1",
          pagina: 84,
          minutos: null,
        },
      ],
    }),
  ).toMatchObject({ pagina: 84, percentual: 35 });
});

it("somente minutos preserva a página e sem total não calcula porcentagem", () => {
  expect(
    montarProgressoDeLeitura({
      total: null,
      registros: [
        {
          dia: "2026-03-16",
          criadoEm: "2026-03-16T10:00:00.000Z",
          id: "1",
          pagina: 84,
          minutos: null,
        },
        {
          dia: "2026-03-17",
          criadoEm: "2026-03-17T10:00:00.000Z",
          id: "2",
          pagina: null,
          minutos: 20,
        },
      ],
    }),
  ).toEqual({ pagina: 84, percentual: null, minutos: 20, lido: false });
});

it("recusa página acima do total e volta sem confirmação", () => {
  expect(
    recusaDoRegistro({ pagina: 250, total: 240, paginaAnterior: 84, confirmouVolta: false }),
  ).not.toBeNull();
  expect(
    recusaDoRegistro({ pagina: 60, total: 240, paginaAnterior: 84, confirmouVolta: false }),
  ).not.toBeNull();
  expect(
    recusaDoRegistro({ pagina: 60, total: 240, paginaAnterior: 84, confirmouVolta: true }),
  ).toBeNull();
});

it("marca o livro como lido quando a página chega ao total", () => {
  expect(
    montarProgressoDeLeitura({
      total: 240,
      registros: [
        {
          dia: "2026-03-16",
          criadoEm: "2026-03-16T10:00:00.000Z",
          id: "1",
          pagina: 240,
          minutos: null,
        },
      ],
    }),
  ).toMatchObject({ pagina: 240, percentual: 100, lido: true });
});

it("resume a semana de segunda a domingo e conta dia apenas com página", () => {
  expect(
    montarSemanaDeLeitura("2026-03-18", [
      { dia: "2026-03-15", pagina: 2, minutos: 50 },
      { dia: "2026-03-16", pagina: 4, minutos: null },
      { dia: "2026-03-17", pagina: null, minutos: 20 },
      { dia: "2026-03-17", pagina: 8, minutos: 5 },
      { dia: "2026-03-23", pagina: null, minutos: 100 },
    ]),
  ).toMatchObject({
    inicio: "2026-03-16",
    fim: "2026-03-22",
    minutos: 25,
    diasDeLeitura: 2,
    dias: [
      { dia: "2026-03-16", minutos: 0, temRegistro: true },
      { dia: "2026-03-17", minutos: 25, temRegistro: true },
      { dia: "2026-03-18", minutos: 0, temRegistro: false },
      { dia: "2026-03-19", minutos: 0, temRegistro: false },
      { dia: "2026-03-20", minutos: 0, temRegistro: false },
      { dia: "2026-03-21", minutos: 0, temRegistro: false },
      { dia: "2026-03-22", minutos: 0, temRegistro: false },
    ],
  });
});

it("destaca a obra com o registro feito por último", () => {
  expect(
    obraDaLeituraAtual([
      { obra: "a", criadoEm: "2026-03-16T10:00:00.000Z", id: "1" },
      { obra: "b", criadoEm: "2026-03-17T10:00:00.000Z", id: "2" },
      { obra: "a", criadoEm: "2026-03-18T10:00:00.000Z", id: "3" },
    ]),
  ).toBe("a");
  expect(obraDaLeituraAtual([])).toBeNull();
});

it("refaz a página pelo dia e, no mesmo dia, pela ordem de criação", () => {
  const anterior = {
    dia: "2026-03-16",
    criadoEm: "2026-03-16T10:00:00.000Z",
    id: "1",
    pagina: 42,
    minutos: 5,
  };
  const posterior = {
    dia: "2026-03-16",
    criadoEm: "2026-03-16T11:00:00.000Z",
    id: "2",
    pagina: 84,
    minutos: 10,
  };
  expect(montarProgressoDeLeitura({ total: 240, registros: [posterior, anterior] })).toMatchObject({
    pagina: 84,
    minutos: 15,
  });
  expect(montarProgressoDeLeitura({ total: 240, registros: [anterior] })).toMatchObject({
    pagina: 42,
    minutos: 5,
  });
});
