import { describe, expect, it } from "vitest";
import { alteracaoDoPerfil } from "../contrato.ts";
import { enderecoDoAtalho, iniciaisDoNome } from "../dominio.ts";

describe("perfil e atalhos", () => {
  it("tira as iniciais da primeira e última palavra visível", () => {
    expect(iniciaisDoNome("  Ana   da Silva  ")).toBe("AS");
    expect(iniciaisDoNome("Clara")).toBe("C");
    expect(iniciaisDoNome("👨‍👩‍👧 Pessoa")).toBe("👨‍👩‍👧P");
  });
  it("completa HTTPS e valida os domínios sem aceitar credenciais", () => {
    expect(enderecoDoAtalho("exemplo.com/portfolio", "portfolio")).toBe(
      "https://exemplo.com/portfolio",
    );
    expect(enderecoDoAtalho("br.linkedin.com/in/pessoa", "linkedin")).toBe(
      "https://br.linkedin.com/in/pessoa",
    );
    expect(enderecoDoAtalho("instagram.com/pessoa", "instagram")).toBe(
      "https://instagram.com/pessoa",
    );
    for (const texto of [
      "javascript:alert(1)",
      "http://exemplo.com",
      "https://pessoa:senha@exemplo.com",
      "https://@exemplo.com",
      "https://",
      `https://exemplo.com/${"a".repeat(2048)}`,
    ]) {
      expect(enderecoDoAtalho(texto, "portfolio")).toBeNull();
    }
    expect(enderecoDoAtalho("linkedin.com.exemplo.invalid", "linkedin")).toBeNull();
    expect(enderecoDoAtalho("naoinstagram.com", "instagram")).toBeNull();
  });
  it("recusa ordem duplicada e endereços que não são o valor normalizado", () => {
    const links = [
      { type: "portfolio", url: "https://exemplo.invalid/" },
      { type: "linkedin", url: null },
      { type: "instagram", url: null },
    ];
    expect(alteracaoDoPerfil.safeParse({ links }).success).toBe(true);
    expect(alteracaoDoPerfil.safeParse({ links: [links[0], links[0], links[2]] }).success).toBe(
      false,
    );
    expect(
      alteracaoDoPerfil.safeParse({
        links: [{ ...links[0], url: "javascript:alert(1)" }, links[1], links[2]],
      }).success,
    ).toBe(false);
  });
});
