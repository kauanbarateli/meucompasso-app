/** Versão que não existe: vai à página 404 sem levar o que veio no endereço. */
import { describe, expect, it } from "vitest";
import { config, proxy } from "../proxy.ts";

const MARCA = "marca-sintetica-do-endereco";
const pedir = (caminho: string) => proxy(new Request(`http://localhost:3000${caminho}`));

it.each([
  `/privacidade/${MARCA}`,
  `/privacidade/99`,
  `/privacidade/01`,
  `/termos/${MARCA}.html`,
  `/termos/1/${MARCA}`,
  `/termos/%3Cscript%3E${MARCA}`,
])("%s cai na página 404 única, sem repetir o endereço", async (caminho) => {
  const resposta = await pedir(caminho);

  // Quem desenha é o notFound() da casca, para um endereço fixo que não existe.
  expect(resposta.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/nao-encontrada");
  expect([...resposta.headers].join()).not.toContain(MARCA);
});

it.each(["/privacidade", "/privacidade/1", "/termos/1", "/contato"])(
  "%s segue",
  async (caminho) => {
    expect((await pedir(caminho)).status).toBe(200);
  },
);

describe("o que passa por aqui", () => {
  it("inclui endereço com ponto debaixo dos dois textos", () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(["/privacidade/:resto*", "/termos/:resto*"]),
    );
  });
});
