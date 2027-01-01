import { describe, expect, it } from "vitest";
import { FONTES_DE_AVISOS } from "../servidor/fontes-de-avisos.ts";

describe("tipos de aviso", () => {
  // O banco e o contrato dos Avisos recusam outro formato: um tipo fora dele derruba a leitura
  // inteira das preferências e da Central, e não só a parte dele.
  it("todo tipo registrado cabe no contrato e no banco", () => {
    for (const { tipo } of FONTES_DE_AVISOS) expect(tipo).toMatch(/^[a-z]{1,40}$/);
  });
});
