import { describe, expect, it } from "vitest";
import { escoposDeAutorizacaoGoogle } from "../google/autorizacao.ts";
import { ESCOPO_DE_ENVIO_GMAIL } from "../google/envio-gmail.ts";
import { ESCOPO_DE_LEITURA_GMAIL } from "../google/gmail.ts";

describe("permissões separadas do Gmail", () => {
  it("não pede envio ao pedir leitura nem leitura ao pedir envio", () => {
    expect(escoposDeAutorizacaoGoogle([ESCOPO_DE_LEITURA_GMAIL])).not.toContain(
      ESCOPO_DE_ENVIO_GMAIL,
    );
    expect(escoposDeAutorizacaoGoogle([ESCOPO_DE_ENVIO_GMAIL])).not.toContain(
      ESCOPO_DE_LEITURA_GMAIL,
    );
    expect(escoposDeAutorizacaoGoogle([ESCOPO_DE_ENVIO_GMAIL])).toContain(ESCOPO_DE_ENVIO_GMAIL);
  });
});
