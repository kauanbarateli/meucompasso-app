import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lerProduto } from "../produto.ts";

const arquivo = JSON.parse(readFileSync(new URL("../../../produto.json", import.meta.url), "utf8"));

describe("produto", () => {
  it("entrega o que está em produto.json", () => {
    expect(lerProduto()).toEqual({
      nome: arquivo.name,
      nomeCurto: arquivo.short_name,
      frase: arquivo.tagline,
      marca: { icone: arquivo.brand.icon, assinatura: arquivo.brand.wordmark },
    });
  });
});
