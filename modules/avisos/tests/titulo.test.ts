import { describe, expect, it } from "vitest";
import { SEM_TITULO, tituloDoAviso } from "../lib/textos.ts";

describe("o título que a Central escreve", () => {
  it("com os valores à mostra, a conta a pagar aparece pelo nome, com os números", () => {
    for (const nome of ["Aluguel 2 de 12", "Pix de R$ 50", "Devolver 30 reais"])
      expect(tituloDoAviso(nome, "contaapagar", true)).toBe(nome);
  });

  it("ocultos, ou sem a confirmação, o nome com número dá lugar ao genérico", () => {
    for (const nome of ["Aluguel 2 de 12", "Pix de R$ 50"]) {
      expect(tituloDoAviso(nome, "contaapagar")).toBe("Conta a pagar");
      expect(tituloDoAviso(nome, "contaapagar", false)).toBe("Conta a pagar");
    }
    expect(tituloDoAviso("Aluguel", "contaapagar")).toBe("Aluguel");
  });

  it("a confirmação vale só para a conta a pagar, e a prévia do fuso continua genérica", () => {
    expect(tituloDoAviso("Pagar R$ 50", "tarefa", true)).toBe("Aviso");
    expect(tituloDoAviso("Reunião 2", "tarefa")).toBe("Reunião 2");
    expect(tituloDoAviso("Aluguel 2 de 12")).toBe("Aviso");
    expect(tituloDoAviso(null, "contaapagar", true)).toBe(SEM_TITULO);
  });
});
