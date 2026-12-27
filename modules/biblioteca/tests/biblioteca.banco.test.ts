import { fuso } from "@app/base/tempo";
import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { criarBibliotecaNoServidor } from "../servidor.ts";

// Sem Notas neste ambiente: o vínculo é provado no serviço montado, em apps/web/tests.
const bibliotecaNoServidor = criarBibliotecaNoServidor({ notas: () => undefined });

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, bibliotecaNoServidor],
    conta: contaNoServidor,
  });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const campos = (dados: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(dados).map(([nome, next]) => [nome, { next }]));

const livro = (page_count: number | null, initial_page: number | null) =>
  campos({ title: "Livro sintético", author: null, edition: null, page_count, initial_page });

const leitura = (
  work_id: string,
  page: number | null,
  minutes: number | null,
  confirmed_rewind = false,
) => campos({ work_id, page, minutes, confirmed_rewind });

async function criarLivro(total: number | null, pagina: number | null) {
  const id = ambiente.novoId();
  const resposta = await a.comando("criarLivro", { entity_id: id, changes: livro(total, pagina) });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

async function resumo(pessoa = a) {
  return (await pessoa.consulta("resumoDaBiblioteca")).corpo.data;
}

async function historico(id: string) {
  return (await a.consulta("historicoDeLeitura", { id })).corpo.data.registros;
}

it("recusa página acima do total na criação do livro e ao registrar leitura", async () => {
  const recusa = {
    result: "rejected",
    code: "pagina_acima_do_total",
    message: "A página não pode passar do total do livro.",
  };
  const criacao = await a.comando("criarLivro", { changes: livro(240, 250) });
  expect(criacao.corpo.receipt).toMatchObject(recusa);
  const id = await criarLivro(240, 84);
  const novo = await a.comando("registrarLeitura", { changes: leitura(id, 250, null) });
  expect(novo.corpo.receipt).toMatchObject(recusa);
  expect((await resumo()).livros[0].progresso).toMatchObject({
    pagina: 84,
    percentual: 35,
    minutos: 0,
  });
});

it("mantém a página ao ler só minutos e a repetição do comando soma uma vez", async () => {
  const id = await criarLivro(null, 84);
  const envio = a.envelope("registrarLeitura", { changes: leitura(id, null, 20) });
  const resposta = await a.enviar(envio);
  expect(resposta.corpo.receipt.result).toBe("applied");
  expect((await a.enviar(envio)).corpo.receipt).toEqual(resposta.corpo.receipt);
  expect((await resumo()).livros[0].progresso).toEqual({
    pagina: 84,
    percentual: null,
    minutos: 20,
    lido: false,
  });
  expect(await historico(id)).toHaveLength(2);
});

it("combina edições de campos diferentes e mostra conflito no mesmo campo", async () => {
  const livroId = await criarLivro(240, null);
  const id = ambiente.novoId();
  await a.comando("registrarLeitura", { entity_id: id, changes: leitura(livroId, 90, 10) });
  const editar = (changes: object) =>
    a.comando("corrigirRegistroDeLeitura", { entity_id: id, observed_version: 1, changes });
  expect((await editar({ page: { seen: 90, next: 100 } })).corpo.receipt.result).toBe("applied");
  expect((await editar({ minutes: { seen: 10, next: 20 } })).corpo.receipt.result).toBe("applied");
  expect((await editar({ page: { seen: 90, next: 110 } })).corpo.receipt).toMatchObject({
    result: "conflict",
    conflicts: [{ field: "page", current: 100 }],
  });
  expect((await resumo()).livros[0].progresso).toMatchObject({ pagina: 100, minutos: 20 });
});

it("confirma voltar páginas em registro novo, correção e exclusão; desfazer restaura as medidas", async () => {
  const livroId = await criarLivro(240, 84);
  const id = ambiente.novoId();
  const confirmar = { confirmed_rewind: { seen: false, next: true } };
  const recusa = { result: "rejected", code: "confirmar_volta_de_paginas" };
  const voltar = await a.comando("registrarLeitura", { changes: leitura(livroId, 70, null) });
  expect(voltar.corpo.receipt).toMatchObject(recusa);
  expect(
    (await a.comando("registrarLeitura", { changes: leitura(livroId, 70, null, true) })).corpo
      .receipt.result,
  ).toBe("applied");
  await a.comando("registrarLeitura", { entity_id: id, changes: leitura(livroId, 96, 20) });
  const corrigir = (confirma: boolean) =>
    a.comando("corrigirRegistroDeLeitura", {
      entity_id: id,
      observed_version: 1,
      changes: { page: { seen: 96, next: 92 }, ...(confirma ? confirmar : {}) },
    });
  expect((await corrigir(false)).corpo.receipt).toMatchObject(recusa);
  expect((await corrigir(true)).corpo.receipt.result).toBe("applied");
  const excluir = (confirma: boolean) =>
    a.comando("excluirRegistroDeLeitura", {
      entity_id: id,
      observed_version: 2,
      changes: {
        deleted: { seen: false, next: true },
        page: { seen: 92, next: 92 },
        minutes: { seen: 20, next: 20 },
        ...(confirma ? confirmar : {}),
      },
    });
  expect((await excluir(false)).corpo.receipt).toMatchObject(recusa);
  expect((await excluir(true)).corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros[0].progresso).toMatchObject({ pagina: 70, minutos: 0 });
  const desfeita = await a.comando("desfazerExclusaoDeLeitura", {
    entity_id: id,
    observed_version: 3,
    changes: { deleted: { seen: true, next: false } },
  });
  expect(desfeita.corpo.receipt.result).toBe("applied");
  expect((await resumo()).livros[0].progresso).toMatchObject({ pagina: 92, minutos: 20 });
});

it("usa a semana do fuso da conta e destaca o livro do último registro", async () => {
  // 0h de segunda em Lisboa e ainda domingo em São Paulo.
  const b = await ambiente.pessoa({ fuso: "Europe/Lisbon" });
  const ate = Date.parse("2026-04-06T00:00:00Z") - Date.parse(ambiente.relogio.agora());
  ambiente.relogio.avancar(ate);
  const primeiro = await criarLivro(240, 30);
  const segundo = await criarLivro(240, null);
  expect(await resumo()).toMatchObject({
    leituraAtual: primeiro,
    semana: { inicio: "2026-03-30", minutos: 0, diasDeLeitura: 1 },
  });
  expect(await resumo(b)).toMatchObject({
    leituraAtual: null,
    semana: { inicio: "2026-04-06", minutos: 0, diasDeLeitura: 0 },
  });
  ambiente.relogio.avancar(4 * 60 * 60 * 1000);
  await a.comando("registrarLeitura", { changes: leitura(segundo, 240, 25) });
  expect(await resumo()).toMatchObject({
    leituraAtual: segundo,
    semana: { inicio: "2026-04-06", minutos: 25, diasDeLeitura: 1 },
  });
});

it("não permite apontar um registro para um livro de outra conta", async () => {
  const id = await criarLivro(240, 84);
  const b = await ambiente.pessoa();
  const resposta = await b.comando("registrarLeitura", { changes: leitura(id, null, 20) });
  expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect((await b.consulta("historicoDeLeitura", { id })).status).toBe(404);
});

it("exporta e exclui obras e registros só da conta pedida", async () => {
  const obraA = await criarLivro(240, 84);
  const b = await ambiente.pessoa();
  const obraB = ambiente.novoId();
  const criacao = await b.comando("criarLivro", { entity_id: obraB, changes: livro(80, 10) });
  expect(criacao.corpo.receipt.result).toBe("applied");
  const { exportar, excluirDoTitular: excluir } = bibliotecaNoServidor.dadosDaConta;
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    exportar({ banco, titular: a.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() }),
  );
  expect(exportado.obras).toMatchObject([{ id: obraA }]);
  expect(exportado.registros).toMatchObject([
    { work_id: obraA, page: 84, read_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
  ]);
  expect(exportado.registros[0]).not.toHaveProperty("entry_order");
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    excluir({ banco, titular: a.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() }),
  );
  expect((await resumo()).livros).toEqual([]);
  expect((await resumo(b)).livros).toMatchObject([{ id: obraB }]);
});

it("recusa excluir uma versão que teve página ou minutos corrigidos", async () => {
  const obra = await criarLivro(240, null);
  const id = ambiente.novoId();
  await a.comando("registrarLeitura", { entity_id: id, changes: leitura(obra, 84, 20) });
  await a.comando("corrigirRegistroDeLeitura", {
    entity_id: id,
    observed_version: 1,
    changes: { page: { seen: 84, next: 120 }, minutes: { seen: 20, next: 95 } },
  });
  const pedido = {
    entity_id: id,
    observed_version: 1,
    changes: {
      deleted: { seen: false, next: true },
      page: { seen: 84, next: 84 },
      minutes: { seen: 20, next: 20 },
    },
  };
  expect((await a.comando("excluirRegistroDeLeitura", pedido)).corpo.receipt).toMatchObject({
    result: "conflict",
    conflicts: [
      { field: "page", current: 120 },
      { field: "minutes", current: 95 },
    ],
  });
  expect(
    (
      await a.comando("excluirRegistroDeLeitura", {
        ...pedido,
        changes: { deleted: pedido.changes.deleted },
      })
    ).corpo.receipt,
  ).toMatchObject({ result: "rejected", code: "invalido" });
  expect(await historico(obra)).toMatchObject([{ id, page: 120, minutes: 95, version: 2 }]);
});

it("reserva o identificador da página inicial mesmo depois do expurgo", async () => {
  const obra = await criarLivro(240, 84);
  const [inicial] = await historico(obra);
  const { id } = inicial;
  const excluiu = await a.comando("excluirRegistroDeLeitura", {
    entity_id: id,
    observed_version: 1,
    changes: {
      deleted: { seen: false, next: true },
      page: { seen: 84, next: 84 },
      minutes: { seen: null, next: null },
    },
  });
  expect(excluiu.corpo.receipt.result).toBe("applied");
  ambiente.relogio.avancar(100 * 24 * 60 * 60 * 1000);
  const agora = ambiente.relogio.agora();
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    bibliotecaNoServidor.excluidos.apagarAnteriores(
      { banco, titular: a.titular, fuso: fuso("UTC"), agora },
      agora,
    ),
  );
  expect(
    (await a.comando("registrarLeitura", { entity_id: id, changes: leitura(obra, 100, null) }))
      .corpo.receipt,
  ).toMatchObject({ result: "rejected", code: "invalido" });
  expect(await historico(obra)).toEqual([]);
});

async function estante(pessoa = a) {
  return (await pessoa.consulta("estanteDaBiblioteca")).corpo.data;
}

async function criarObra(
  comando: "criarSerie" | "criarFilme",
  dados: Record<string, unknown>,
  pessoa = a,
) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando(comando, { entity_id: id, changes: campos(dados) });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

const serie = (mais: Record<string, unknown> = {}) =>
  criarObra("criarSerie", {
    title: "Entre margens",
    release_year: null,
    season_episodes: [8, 8],
    season: 2,
    episode: 3,
    ...mais,
  });

const filme = (mais: Record<string, unknown> = {}) =>
  criarObra("criarFilme", {
    title: "Luz de julho",
    release_year: null,
    duration_minutes: 108,
    initial_minute: 42,
    ...mais,
  });

const assistido = (
  work_id: string,
  medida: { season?: number; episode?: number; minute?: number },
  confirmed_rewind = false,
) =>
  campos({
    work_id,
    season: medida.season ?? null,
    episode: medida.episode ?? null,
    minute: medida.minute ?? null,
    confirmed_rewind,
  });

const obra = async (id: string) =>
  (await estante()).obras.find((item: { id: string }) => item.id === id);

it("marcar o episódio passa ao seguinte, e o 8 de 8 oferece a temporada ou a conclusão", async () => {
  const id = await serie();
  expect(await obra(id)).toMatchObject({ vistos: 3, proximo: { temporada: 2, episodio: 4 } });
  const marcar = async (season: number, episode: number) =>
    (await a.comando("registrarAssistido", { changes: assistido(id, { season, episode }) })).corpo
      .receipt.result;
  expect(await marcar(2, 4)).toBe("applied");
  expect((await obra(id)).proximo).toEqual({ temporada: 2, episodio: 5 });
  expect(await marcar(2, 8)).toBe("applied");
  // Sem temporada seguinte não há próximo, e a série não se conclui sozinha.
  expect(await obra(id)).toMatchObject({ proximo: null, situacao: "em_andamento" });

  const primeira = await serie({ season: 1, episode: 8 });
  expect((await obra(primeira)).proximo).toEqual({ temporada: 2, episodio: 1 });
});

it("recusa o minuto acima da duração e reduzir a duração abaixo do que foi visto", async () => {
  const id = await filme();
  const acima = await a.comando("registrarAssistido", { changes: assistido(id, { minute: 109 }) });
  expect(acima.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "minuto_acima_da_duracao",
  });
  const menor = await a.comando("alterarObra", {
    entity_id: id,
    observed_version: 1,
    changes: { duration_minutes: { seen: 108, next: 41 } },
  });
  expect(menor.corpo.receipt).toMatchObject({ code: "duracao_menor_que_o_visto" });
  expect(await obra(id)).toMatchObject({ minuto: 42, duration_minutes: 108 });
});

it("voltar pede confirmação, e desfazer o registro devolve a posição e a situação", async () => {
  const id = await filme();
  const abandonar = await a.comando("alterarObra", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: null, next: "abandonado" } },
  });
  expect(abandonar.corpo.receipt.result).toBe("applied");
  const volta = await a.comando("registrarAssistido", { changes: assistido(id, { minute: 10 }) });
  expect(volta.corpo.receipt).toMatchObject({ code: "confirmar_volta" });
  const registro = ambiente.novoId();
  const retomou = await a.comando("registrarAssistido", {
    entity_id: registro,
    changes: assistido(id, { minute: 50 }),
  });
  expect(retomou.corpo.receipt.result).toBe("applied");
  expect(await obra(id)).toMatchObject({ minuto: 50 });
  const desfeito = await a.comando("desfazerAssistido", {
    entity_id: registro,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(desfeito.corpo.receipt.result).toBe("applied");
  expect(await obra(id)).toMatchObject({ minuto: 42, situacao: "abandonado" });
});

it("duas obras de mesmo título têm progressos separados", async () => {
  const antiga = await filme({ release_year: 1999, initial_minute: 5 });
  const nova = await filme({ release_year: 2024, initial_minute: null });
  await a.comando("registrarAssistido", { changes: assistido(nova, { minute: 90 }) });
  expect(await obra(antiga)).toMatchObject({ minuto: 5, release_year: 1999 });
  expect(await obra(nova)).toMatchObject({ minuto: 90, release_year: 2024 });
});

it("excluir a obra a tira da estante, e desfazer a devolve com o progresso", async () => {
  const id = await serie();
  const excluir = await a.comando("excluirObra", {
    entity_id: id,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(excluir.corpo.receipt.result).toBe("applied");
  expect(await obra(id)).toBeUndefined();
  const marcar = await a.comando("registrarAssistido", {
    changes: assistido(id, { season: 2, episode: 4 }),
  });
  expect(marcar.corpo.receipt.code).toBe("nao_encontrado");
  const voltar = await a.comando("desfazerExclusaoDeObra", {
    entity_id: id,
    observed_version: 2,
    changes: { deleted: { seen: true, next: false } },
  });
  expect(voltar.corpo.receipt.result).toBe("applied");
  expect(await obra(id)).toMatchObject({ temporada: 2, vistos: 3 });
});

it("o livro excluído sai da leitura atual e da semana", async () => {
  const id = await criarLivro(200, 20);
  expect((await estante()).livros).toMatchObject([{ id, situacao: "em_andamento" }]);
  const excluir = await a.comando("excluirObra", {
    entity_id: id,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(excluir.corpo.receipt.result).toBe("applied");
  expect(await resumo()).toMatchObject({ livros: [], leituraAtual: null });
});
