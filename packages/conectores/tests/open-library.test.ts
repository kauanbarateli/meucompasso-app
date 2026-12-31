import { describe, expect, it } from "vitest";
import { criarOpenLibrary } from "../open-library.ts";

const AGENTE = "Produto de teste (contato@exemplo.invalid)";

function comResposta(resposta: () => Response) {
  const pedidos: string[] = [];
  const openLibrary = criarOpenLibrary({
    agente: AGENTE,
    buscar: async (endereco) => {
      pedidos.push(String(endereco));
      return resposta();
    },
  });
  return { openLibrary, pedidos };
}
const json = (corpo: unknown) => () => Response.json(corpo);

describe("busca", () => {
  it("prefere a capa e o título da edição, sem repetir capa e com no máximo quatro", async () => {
    const { openLibrary } = comResposta(
      json({
        docs: [
          {
            title: "Original",
            author_name: ["Autora", "Tradutor"],
            first_publish_year: 1950,
            cover_i: 1,
            editions: { docs: [{ title: "Edição em português", cover_i: 2 }] },
          },
          { title: "Mesma capa", cover_i: 2 },
          { title: "Sem capa nenhuma" },
          { title: "Capa estranha", cover_i: -1 },
          { title: "Terceiro", cover_i: 3 },
          { title: "Quarto", cover_i: 4 },
          { title: "Quinto", cover_i: 5 },
          { title: "Sexto", cover_i: 6 },
        ],
      }),
    );
    const capas = await openLibrary.procurar({ title: "Original" });
    expect(capas).toEqual([
      { cover_id: 2, title: "Edição em português", author: "Autora", year: 1950 },
      { cover_id: 3, title: "Terceiro", author: null, year: null },
      { cover_id: 4, title: "Quarto", author: null, year: null },
      { cover_id: 5, title: "Quinto", author: null, year: null },
    ]);
  });

  it("corta o texto que viria maior que o cadastro aceita", async () => {
    const { openLibrary } = comResposta(
      json({ docs: [{ title: "a".repeat(500), author_name: ["b".repeat(500)], cover_i: 9 }] }),
    );
    const [capa] = await openLibrary.procurar({ title: "a" });
    expect(capa?.title).toHaveLength(200);
    expect(capa?.author).toHaveLength(200);
  });

  it("resposta fora do formato ou com erro vira falha, não lista vazia", async () => {
    for (const resposta of [
      () => new Response("fora do ar", { status: 503 }),
      () => new Response("<html>", { status: 200 }),
      json({ outra: "coisa" }),
    ]) {
      await expect(comResposta(resposta).openLibrary.procurar({ title: "x" })).rejects.toThrow();
    }
  });
});

describe("imagem", () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const imagem =
    (tipo: string, corpo: ConstructorParameters<typeof Response>[0] = bytes) =>
    () =>
      new Response(corpo, { headers: { "content-type": tipo } });

  it("entrega o JPEG ou PNG pelo número da capa", async () => {
    const { openLibrary, pedidos } = comResposta(imagem("image/jpeg"));
    expect(await openLibrary.imagem(77)).toEqual({ tipo: "image/jpeg", bytes });
    expect(pedidos).toEqual(["https://covers.openlibrary.org/b/id/77-M.jpg?default=false"]);
  });

  it("capa que não existe é ausência; outro conteúdo ou tamanho demais é falha", async () => {
    expect(
      await comResposta(() => new Response(null, { status: 404 })).openLibrary.imagem(1),
    ).toBeNull();
    for (const resposta of [
      imagem("text/html"),
      imagem("image/svg+xml"),
      imagem("image/jpeg", new Uint8Array(2 * 1024 * 1024 + 1)),
      () => new Response(null, { status: 500 }),
    ]) {
      await expect(comResposta(resposta).openLibrary.imagem(1)).rejects.toThrow();
    }
  });
});
