/** Assunto e texto saem do nome de `produto.json`, sem editar modelo. */
import { lerProduto } from "@app/base/produto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modeloDeEmail, nomeDoRemetente, type TipoDeEmail } from "../lib/modelos-de-email.ts";

const TIPOS: TipoDeEmail[] = [
  "confirmacao",
  "troca",
  "recuperacao",
  "disputa",
  "senha_trocada",
  "seguranca",
  "email_trocado",
  "exclusao",
];

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@app/base/produto");
});

describe("modelos de e-mail", () => {
  it.each(TIPOS)("o assunto de %s traz o nome do produto, em uma linha", (tipo) => {
    const { assunto, texto } = modeloDeEmail(tipo);

    expect(assunto).toContain(lerProduto().nome);
    expect(assunto).not.toMatch(/[\r\n]|http/);
    expect(texto).not.toBe("");
  });

  it("trocar o nome muda assunto e remetente, e quebra de linha não passa", async () => {
    vi.doMock("@app/base/produto", () => ({ lerProduto: () => ({ nome: "Outro\r\nBcc: x" }) }));
    const outro = await import("../lib/modelos-de-email.ts");

    for (const tipo of TIPOS) expect(outro.modeloDeEmail(tipo).assunto).toContain("Outro Bcc: x");
    expect(outro.nomeDoRemetente()).toBe("Outro Bcc: x");
    expect(nomeDoRemetente()).not.toContain("Outro");
  });
});

it("as mensagens de prova orientam a ignorar pedidos não feitos e a proteger o código", () => {
  for (const tipo of ["confirmacao", "troca"] as const) {
    expect(modeloDeEmail(tipo).texto).toContain("Não compartilhe o código com ninguém");
    expect(modeloDeEmail(tipo).texto).toContain("ignore esta mensagem");
  }
  expect(modeloDeEmail("disputa").texto).toContain("ignore esta mensagem");
});
