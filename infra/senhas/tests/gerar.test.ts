import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { DESTINO, gerar } from "../gerar.ts";

it("a lista guardada é a que o comando gera do pacote instalado, com o aviso de licença", () => {
  const gerada = gerar();

  expect(readFileSync(DESTINO, "utf8")).toBe(gerada);
  // É o que a conferência da compilação procura no que vai ao navegador.
  expect(gerada).toContain("`sentinela-da-lista-de-senhas-que-fica-no-servidor\n");
  expect(gerada).toContain("Copyright (c) 2024 zxcvbn-ts");
  expect(gerada).toContain("Any redistribution of this package must retain this notice.");
});
