import { describe, expect, it } from "vitest";
import { aparencia } from "../contrato.ts";
import { APARENCIA_INICIAL, movimentoReduzido } from "../dominio.ts";
import { aplicarAparencia } from "../interface.tsx";

describe("aparência da conta", () => {
  it("começa seguindo o sistema, com transparência e sem redução própria", () => {
    expect(APARENCIA_INICIAL).toEqual({
      tema: "sistema",
      transparencia: true,
      reduzirMovimento: false,
    });
    expect(aparencia.parse(APARENCIA_INICIAL)).toEqual(APARENCIA_INICIAL);
  });

  it("reduz movimento se a conta ou o sistema pedir", () => {
    expect(movimentoReduzido(APARENCIA_INICIAL, false)).toBe(false);
    expect(movimentoReduzido(APARENCIA_INICIAL, true)).toBe(true);
    expect(movimentoReduzido({ ...APARENCIA_INICIAL, reduzirMovimento: true }, false)).toBe(true);
  });

  it("recusa escolhas desconhecidas ou incompletas", () => {
    expect(aparencia.safeParse({ ...APARENCIA_INICIAL, tema: "azul" }).success).toBe(false);
    expect(aparencia.safeParse({ tema: "claro" }).success).toBe(false);
  });
});

it("aplica a escolha e volta a seguir o sistema sem guardar dados", () => {
  const atributos = new Map<string, string>();
  const raiz = {
    setAttribute: (nome: string, valor: string) => atributos.set(nome, valor),
    removeAttribute: (nome: string) => atributos.delete(nome),
    toggleAttribute: (nome: string, ativo: boolean) =>
      ativo ? atributos.set(nome, "") : atributos.delete(nome),
  } as unknown as HTMLElement;
  aplicarAparencia(raiz, { tema: "grafite", transparencia: false, reduzirMovimento: true });
  expect(Object.fromEntries(atributos)).toEqual({
    "data-mc-theme": "grafite",
    "data-mc-sem-transparencia": "",
    "data-mc-reduzir-movimento": "",
  });
  aplicarAparencia(raiz, APARENCIA_INICIAL);
  expect(atributos.size).toBe(0);
});
