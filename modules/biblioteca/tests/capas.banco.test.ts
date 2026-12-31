import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { criarBibliotecaNoServidor } from "../servidor.ts";

const biblioteca = criarBibliotecaNoServidor({ notas: () => undefined });

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, biblioteca],
    conta: contaNoServidor,
  });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const campos = (dados: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(dados).map(([nome, next]) => [nome, { next }]));
const livro = (extra: Record<string, unknown> = {}) =>
  campos({
    title: "Livro sintético",
    author: null,
    edition: null,
    page_count: 200,
    initial_page: null,
    ...extra,
  });
const resumo = async () => (await a.consulta("resumoDaBiblioteca")).corpo.data;

async function criar(comando: string, changes: object) {
  const id = ambiente.novoId();
  const resposta = await a.comando(comando, { entity_id: id, changes });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

it("capa achada: a escolhida sai igual na estante e na leitura atual", async () => {
  const id = await criar("criarLivro", livro({ cover_id: 240727 }));
  await a.comando("registrarLeitura", {
    changes: campos({ work_id: id, page: 10, minutes: null, confirmed_rewind: false }),
  });
  const escolhida = { cover_id: 240727, capa: "/api/v1/capas/240727" };
  const { livros, leituraAtual } = await resumo();
  expect(livros[0]).toMatchObject(escolhida);
  expect(leituraAtual).toBe(id);
  expect((await a.consulta("leituraAtual")).corpo.data.livro).toMatchObject(escolhida);

  const trocar = (versao: number, seen: number | null, next: number | null) =>
    a.comando("alterarObra", {
      entity_id: id,
      observed_version: versao,
      changes: { cover_id: { seen, next } },
    });
  expect((await trocar(1, 240727, 99)).corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros[0]).toMatchObject({ capa: "/api/v1/capas/99" });
  // Quem escolheu sobre a capa antiga não passa por cima da mais nova.
  expect((await trocar(1, 240727, 5)).corpo.receipt.result).toBe("conflict");
  expect((await trocar(2, 99, null)).corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros[0]).toMatchObject({ cover_id: null, capa: null });
});

it("sem capa: o cadastro como a tela atual envia continua valendo", async () => {
  await criar("criarLivro", livro());
  expect((await resumo()).livros[0]).toMatchObject({ cover_id: null, capa: null });
});

it("recusa capa em filme ou série e número de capa que não existe", async () => {
  const filme = await criar(
    "criarFilme",
    campos({
      title: "Filme sintético",
      release_year: null,
      duration_minutes: 90,
      initial_minute: null,
    }),
  );
  const resposta = await a.comando("alterarObra", {
    entity_id: filme,
    observed_version: 1,
    changes: { cover_id: { seen: null, next: 7 } },
  });
  expect(resposta.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "invalido",
    message: "Capa só se escolhe em livro.",
  });
  for (const cover_id of [0, -3, 1.5, "7"]) {
    const recusado = await a.comando("criarLivro", { changes: livro({ cover_id }) });
    expect(recusado.corpo.receipt.result).toBe("rejected");
  }
});

it("a cópia dos dados leva a capa escolhida", async () => {
  await criar("criarLivro", livro({ cover_id: 240727 }));
  const partes = biblioteca.dadosDaConta?.partes ?? [];
  const obras = partes.find(({ leitura }) => leitura?.campos.cover_id);
  expect(obras?.leitura?.campos.cover_id?.rotulo).toBe("Capa escolhida na Open Library");
  expect(obras?.leitura?.campos.reading_session?.rotulo).toBe("Leitura em andamento");
});
