import { type BlocoDoPainel, Painel } from "@app/painel/interface";
import { describe, expect, it } from "vitest";

const leitura = () => ({
  disponivel: false,
  fuso: null,
  demorado: false,
  atualizadoEm: null,
  tentarDeNovo: () => {},
});
const registro = {
  id: "prova",
  titulo: "Prova",
  Bloco: () => null,
  acompanhamento: { consulta: "leituraSintetica", useLeitura: leitura },
  lugar: { coluna: "larga", ordem: 1 },
} as const;

describe("montagem dos blocos", () => {
  it("recusa acompanhamento ausente", () => {
    const { acompanhamento: _omitido, ...semAcompanhamento } = registro;
    expect(() => Painel({ blocos: [semAcompanhamento as unknown as BlocoDoPainel] })).toThrow(
      /acompanhamento/i,
    );
  });
  it("recusa lugar ausente e inválido", () => {
    const { lugar: _omitido, ...semLugar } = registro;
    expect(() => Painel({ blocos: [semLugar as unknown as BlocoDoPainel] })).toThrow(/lugar/i);
    expect(() =>
      Painel({
        blocos: [{ ...registro, lugar: { coluna: "estreita", ordem: 0 } } as BlocoDoPainel],
      }),
    ).toThrow(/lugar/i);
  });
  it("recusa dois blocos no mesmo lugar", () => {
    expect(() => Painel({ blocos: [registro, { ...registro, id: "outro" }] })).toThrow(/lugar/i);
  });
  it("aceita lugares distintos", () => {
    expect(() =>
      Painel({
        blocos: [registro, { ...registro, id: "outro", lugar: { coluna: "estreita", ordem: 1 } }],
      }),
    ).not.toThrow();
  });
});
