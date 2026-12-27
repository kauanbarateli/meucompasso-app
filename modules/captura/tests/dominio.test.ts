import { describe, expect, it } from "vitest";
import { novaCaptura } from "../contrato.ts";
import { situacaoDaCaptura, tituloDoTexto } from "../dominio.ts";

describe("título que sai do texto", () => {
  it("é o texto inteiro quando ele cabe numa linha", () => {
    expect(tituloDoTexto("  Ligar para o contador  ", 200)).toEqual({
      titulo: "Ligar para o contador",
      inteiro: true,
    });
  });

  it("é a primeira linha escrita, e avisa que há mais", () => {
    expect(tituloDoTexto("\n\nIdeia\ndetalhe", 200)).toEqual({ titulo: "Ideia", inteiro: false });
  });

  it("corta à vista o que passa do limite, sem partir um emoji", () => {
    const { titulo, inteiro } = tituloDoTexto("🙂".repeat(10), 5);
    expect(titulo).toBe(`${"🙂".repeat(4)}…`);
    expect(inteiro).toBe(false);
  });
});

describe("situação", () => {
  const destination = { type: "tarefa", id: "x" };

  it("com destino é convertida, mesmo arquivada", () => {
    expect(situacaoDaCaptura({ archived: true, destination })).toBe("convertida");
    expect(situacaoDaCaptura({ archived: true, destination: null })).toBe("arquivada");
    expect(situacaoDaCaptura({ archived: false, destination: null })).toBe("pendente");
  });
});

describe("texto", () => {
  it("não aceita só espaços, o caractere nulo nem mais que o teto", () => {
    for (const text of ["  \n ", "a\u0000b", "a".repeat(10_001)]) {
      expect(novaCaptura.safeParse({ text }).success).toBe(false);
    }
    expect(novaCaptura.safeParse({ text: "🙂".repeat(10_000) }).success).toBe(true);
  });
});
