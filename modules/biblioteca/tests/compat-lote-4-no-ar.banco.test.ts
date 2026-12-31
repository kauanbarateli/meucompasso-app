import { fuso } from "@app/base/tempo";
import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { criarBibliotecaNoServidor } from "../servidor.ts";

/** Prova do lote 4: o código que está no ar, sobre o banco com as duas migrações do MS-33. */
const biblioteca = criarBibliotecaNoServidor({ notas: () => undefined });
const CAPA = 240727;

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

async function criarLivro(pessoa = a) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando("criarLivro", {
    entity_id: id,
    changes: campos({
      title: "Livro sintético",
      author: null,
      edition: null,
      page_count: 200,
      initial_page: 10,
    }),
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

const novas = async (id: string) =>
  (await ambiente.comoAdmin("SELECT cover_id, reading_session FROM works WHERE id = $1", [id]))[0];

/** O que o serviço novo deixaria na linha do livro. */
async function comoOServicoNovo(id: string) {
  const agora = ambiente.relogio.agora();
  const sessao = {
    id: ambiente.novoId(),
    version: 1,
    status: "andando",
    accumulated_ms: 0,
    marked_at: agora,
    changed_at: agora,
    channel: "web",
  };
  await ambiente.comoAdmin(
    "UPDATE works SET cover_id = $2, reading_session = $3::jsonb WHERE id = $1",
    [id, CAPA, JSON.stringify(sessao)],
  );
  return { cover_id: CAPA, reading_session: sessao };
}

const resumo = async (pessoa = a) => (await pessoa.consulta("resumoDaBiblioteca")).corpo.data;

it("o banco desta prova tem as colunas novas e as regras já conferidas", async () => {
  expect(
    await ambiente.comoAdmin(
      `SELECT conname, convalidated FROM pg_constraint
       WHERE conname IN ('works_capa', 'works_leitura_em_andamento') ORDER BY conname`,
    ),
  ).toEqual([
    { conname: "works_capa", convalidated: true },
    { conname: "works_leitura_em_andamento", convalidated: true },
  ]);
});

it("a versão no ar cria livro sem conhecer as colunas novas", async () => {
  const id = await criarLivro();
  expect(await novas(id)).toEqual({ cover_id: null, reading_session: null });
  expect((await resumo()).livros).toMatchObject([{ id, progresso: { pagina: 10 } }]);
});

it("com capa e leitura gravadas pelo serviço novo, a versão no ar lê, edita, registra e exclui", async () => {
  const id = await criarLivro();
  const guardado = await comoOServicoNovo(id);
  expect((await resumo()).livros).toMatchObject([{ id, title: "Livro sintético" }]);

  const editar = await a.comando("alterarObra", {
    entity_id: id,
    observed_version: 1,
    changes: { title: { seen: "Livro sintético", next: "Livro editado" } },
  });
  expect(editar.corpo.receipt.result).toBe("applied");
  const registrar = await a.comando("registrarLeitura", {
    changes: campos({ work_id: id, page: 40, minutes: 25, confirmed_rewind: false }),
  });
  expect(registrar.corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros).toMatchObject([
    { id, title: "Livro editado", progresso: { pagina: 40, minutos: 25 } },
  ]);
  expect((await a.consulta("historicoDeLeitura", { id })).corpo.data.registros).toHaveLength(2);
  // Nada do que o serviço novo guardou se perde na edição.
  expect(await novas(id)).toEqual(guardado);

  const excluir = await a.comando("excluirObra", {
    entity_id: id,
    observed_version: 2,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(excluir.corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros).toEqual([]);
  const voltar = await a.comando("desfazerExclusaoDeObra", {
    entity_id: id,
    observed_version: 3,
    changes: { deleted: { seen: true, next: false } },
  });
  expect(voltar.corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros).toMatchObject([{ id, title: "Livro editado" }]);
  expect(await novas(id)).toEqual(guardado);
});

it("a versão no ar copia e apaga os dados da conta com as colunas preenchidas", async () => {
  const id = await criarLivro();
  await comoOServicoNovo(id);
  const b = await ambiente.pessoa();
  const deB = await criarLivro(b);
  const contexto = { titular: a.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() };
  const { exportar, excluirDoTitular } = biblioteca.dadosDaConta;
  const copia = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    exportar({ banco, ...contexto }),
  );
  expect(copia.obras).toMatchObject([{ id }]);
  await ambiente.banco.comoPessoa(a.titular, (banco) => excluirDoTitular({ banco, ...contexto }));
  expect(await novas(id)).toBeUndefined();
  expect((await resumo(b)).livros).toMatchObject([{ id: deB }]);
});
