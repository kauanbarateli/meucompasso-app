import { criarBibliotecaNoServidor } from "@app/biblioteca/servidor";
import { criarOpenLibrary } from "@app/conectores/open-library";
import { simularOpenLibrary } from "@app/conectores/simulador-open-library";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openLibraryDoAmbiente, tratarCapa } from "../servidor/capas.ts";

const AGENTE = "Produto de teste (contato@exemplo.invalid)";
const simulada = simularOpenLibrary();
const openLibrary = criarOpenLibrary({ agente: AGENTE, buscar: simulada.buscar });
const ligada = criarBibliotecaNoServidor({ notas: () => undefined, capas: openLibrary });
const desligada = criarBibliotecaNoServidor({ notas: () => undefined });

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor, ligada], conta: contaNoServidor });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  simulada.reiniciar();
});
afterAll(() => ambiente?.fechar());

async function procurar(
  entrada: object,
  { api = ambiente.api, pessoa = a }: { api?: Ambiente["api"]; pessoa?: Pessoa } = {},
) {
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/procurarCapas`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(entrada),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

const capa = (
  coverId: string,
  { cookie = a.cabecalhos.cookie, catalogo = openLibrary as typeof openLibrary | null } = {},
) =>
  tratarCapa(
    new Request(`${ORIGEM}/api/v1/capas/${coverId}`, cookie ? { headers: { cookie } } : {}),
    { coverId },
    ambiente.fontes,
    catalogo ?? undefined,
  );

it("capa achada: a busca sai do servidor só com título e autor", async () => {
  const { status, corpo } = await procurar({
    title: "Livro sintético",
    author: "Autora sintética",
  });
  expect(status).toBe(200);
  expect(corpo.data).toEqual({
    situacao: "ok",
    capas: [
      {
        cover_id: 240727,
        title: "Livro sintético",
        author: "Autora sintética",
        year: 1999,
        preview: "/api/v1/capas/240727",
      },
    ],
  });
  expect(simulada.pedidos).toHaveLength(1);
  const pedido = simulada.pedidos[0];
  const endereco = new URL(pedido?.endereco ?? "");
  expect(endereco.origin + endereco.pathname).toBe("https://openlibrary.org/search.json");
  expect([...endereco.searchParams.keys()].sort()).toEqual([
    "author",
    "fields",
    "lang",
    "limit",
    "title",
  ]);
  // Só o nome do app e o contato dele vão junto: nada da pessoa nem da sessão.
  expect(pedido?.cabecalhos).toEqual({ "user-agent": AGENTE });
  expect(pedido?.endereco).not.toContain(a.titular);
});

it("procura por ISBN sem separadores e recusa pedido sem título nem ISBN", async () => {
  expect((await procurar({ isbn: "978-85 359-0277-5" })).corpo.data.situacao).toBe("ok");
  const endereco = new URL(simulada.pedidos[0]?.endereco ?? "");
  expect(endereco.searchParams.get("q")).toBe("isbn:9788535902775");
  expect(endereco.searchParams.has("title")).toBe(false);
  for (const entrada of [
    {},
    { author: "Autora sintética" },
    { isbn: "123" },
    { isbn: "978-85-359-0277-X5" },
    { title: "   " },
    { title: "Livro", email: "pessoa@exemplo.invalid" },
  ]) {
    expect((await procurar(entrada)).status).not.toBe(200);
  }
  expect(simulada.pedidos).toHaveLength(1);
});

it("sem capa: a busca volta vazia e o cadastro segue com a capa ilustrada", async () => {
  simulada.programar("sem_capa");
  expect((await procurar({ title: "Livro sintético" })).corpo.data).toEqual({
    situacao: "ok",
    capas: [],
  });
  expect((await capa("240727")).status).toBe(404);
});

it("serviço fora do ar: a busca avisa, a capa responde 503 e o resto continua", async () => {
  simulada.programar("fora_do_ar");
  expect(await procurar({ title: "Livro sintético" })).toMatchObject({
    status: 200,
    corpo: { data: { situacao: "indisponivel", capas: [] } },
  });
  expect((await capa("240727")).status).toBe(503);
  expect((await a.consulta("resumoDaBiblioteca")).status).toBe(200);
});

it("desligada por configuração: nada sai do servidor", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [contaNoServidor, desligada] });
  expect((await procurar({ title: "Livro sintético" }, { api })).corpo.data).toEqual({
    situacao: "desligada",
    capas: [],
  });
  expect((await capa("240727", { catalogo: null })).status).toBe(404);
  expect(simulada.pedidos).toEqual([]);

  // A tela só oferece a busca quando o serviço diz que ela está ligada.
  expect((await a.consulta("resumoDaBiblioteca")).corpo.data.busca_de_capas).toBe(true);
  const resumo = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/resumoDaBiblioteca`, { headers: a.cabecalhos }),
  );
  expect((await resumo.json()).data).not.toHaveProperty("busca_de_capas");
});

it("só liga com o interruptor e o contato juntos", () => {
  const contato = { OPEN_LIBRARY_CONTATO: "contato@exemplo.invalid" };
  expect(openLibraryDoAmbiente({})).toBeUndefined();
  expect(openLibraryDoAmbiente(contato)).toBeUndefined();
  expect(openLibraryDoAmbiente({ BUSCA_DE_CAPAS: "ligada" })).toBeUndefined();
  expect(
    openLibraryDoAmbiente({ BUSCA_DE_CAPAS: "ligada", OPEN_LIBRARY_CONTATO: "  " }),
  ).toBeUndefined();
  expect(openLibraryDoAmbiente({ BUSCA_DE_CAPAS: "sim", ...contato })).toBeUndefined();
  expect(openLibraryDoAmbiente({ BUSCA_DE_CAPAS: "ligada", ...contato })).toBeDefined();
});

it("a imagem passa pelo servidor, só para quem tem sessão", async () => {
  const resposta = await capa("240727");
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("content-type")).toBe("image/jpeg");
  expect(resposta.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
  expect(resposta.headers.get("x-content-type-options")).toBe("nosniff");
  expect((await resposta.arrayBuffer()).byteLength).toBeGreaterThan(0);
  expect(simulada.pedidos).toEqual([
    {
      endereco: "https://covers.openlibrary.org/b/id/240727-M.jpg?default=false",
      cabecalhos: { "user-agent": AGENTE },
    },
  ]);

  simulada.reiniciar();
  expect((await capa("240727", { cookie: "" })).status).toBe(401);
  expect((await capa("240727", { cookie: "sessao=inventada" })).status).toBe(401);
  for (const invalido of ["0", "-1", "abc", "1.5", "99999999999", "[coverId]"]) {
    expect((await capa(invalido)).status).toBe(404);
  }
  expect(simulada.pedidos).toEqual([]);
});
