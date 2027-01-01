import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { DESTINO, DESTINO_LONGAS, gerar, gerarLongas } from "../gerar.ts";

it("a lista guardada é a que o comando gera do pacote instalado, com o aviso de licença", () => {
  const gerada = gerar();

  expect(readFileSync(DESTINO, "utf8")).toBe(gerada);
  // É o que a conferência da compilação procura no que vai ao navegador.
  expect(gerada).toContain("`sentinela-da-lista-de-senhas-que-fica-no-servidor\n");
  expect(gerada).toContain("Copyright (c) 2024 zxcvbn-ts");
  expect(gerada).toContain("Any redistribution of this package must retain this notice.");
});

it("mantém o recorte do Cofre na mesma versão e com os mesmos avisos da lista da conta", () => {
  expect(readFileSync(DESTINO_LONGAS, "utf8")).toBe(gerarLongas());
  const origem = (arquivo: URL) => readFileSync(arquivo, "utf8").match(/^ \* Origem: .+$/m)?.[0];
  expect(origem(DESTINO_LONGAS)).toBe(origem(DESTINO));
  expect(gerarLongas()).toContain("Copyright (c) 2024 zxcvbn-ts");
  expect(gerarLongas()).toContain("Any redistribution of this package must retain this notice.");
  expect(gerarLongas()).not.toContain("sentinela-da-lista-de-senhas");
});
