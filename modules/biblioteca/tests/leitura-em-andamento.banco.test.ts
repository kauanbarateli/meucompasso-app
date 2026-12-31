import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBibliotecaNoServidor } from "../servidor.ts";

const biblioteca = criarBibliotecaNoServidor({ notas: () => undefined });
const MINUTO = 60_000;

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

async function criarLivro(total: number | null = 200, pagina: number | null = 10, pessoa = a) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando("criarLivro", {
    entity_id: id,
    changes: campos({
      title: "Livro sintético",
      author: null,
      edition: null,
      page_count: total,
      initial_page: pagina,
    }),
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

const passar = (minutos: number) => ambiente.relogio.avancar(minutos * MINUTO);
const agora = () => ambiente.relogio.agora();

async function andamento(pessoa = a) {
  return (await pessoa.consulta("sessaoDeLeitura")).corpo.data.sessao;
}

async function historico(id: string) {
  return (await a.consulta("historicoDeLeitura", { id })).corpo.data.registros;
}

async function progresso(id: string) {
  const { livros } = (await a.consulta("resumoDaBiblioteca")).corpo.data;
  return livros.find((livro: { id: string }) => livro.id === id).progresso;
}

async function iniciar(work_id: string, id = ambiente.novoId(), pessoa = a) {
  const resposta = await pessoa.comando("iniciarSessaoDeLeitura", {
    entity_id: id,
    changes: campos({ work_id }),
  });
  return { id, recibo: resposta.corpo.receipt };
}

/** Pausar e retomar, como a tela chama. `at` é a hora em que a pessoa tocou no botão. */
function mudar(
  nome: "pausar" | "retomar",
  id: string,
  versao: number,
  extra: Record<string, unknown> = {},
  pessoa = a,
) {
  const [de, para] = nome === "pausar" ? ["andando", "pausada"] : ["pausada", "andando"];
  return pessoa.comando(`${nome}SessaoDeLeitura`, {
    entity_id: id,
    observed_version: versao,
    changes: {
      status: { seen: de, next: para },
      ...Object.fromEntries(
        Object.entries(extra).map(([campo, next]) => [campo, { seen: null, next }]),
      ),
    },
  });
}

function envioDoFim(
  id: string,
  versao: number,
  dados: Record<string, unknown>,
  status: "andando" | "pausada" = "andando",
) {
  return a.envelope("encerrarSessaoDeLeitura", {
    entity_id: id,
    observed_version: versao,
    changes: {
      status: { seen: status, next: "concluida" },
      ...Object.fromEntries(
        Object.entries({ confirmed_rewind: false, ...dados }).map(([campo, next]) => [
          campo,
          { seen: null, next },
        ]),
      ),
    },
  });
}

const encerrar = async (...dados: Parameters<typeof envioDoFim>) =>
  (await a.enviar(envioDoFim(...dados))).corpo.receipt;

describe("sessão de leitura", () => {
  it("sessão com pausa: o fim grava minutos e página num registro só", async () => {
    const livro = await criarLivro();
    const inicio = agora();
    const { id, recibo } = await iniciar(livro);
    expect(recibo.result).toBe("applied");
    expect(await andamento()).toMatchObject({
      id,
      version: 1,
      work_id: livro,
      title: "Livro sintético",
      page: 10,
      page_count: 200,
      status: "andando",
      accumulated_ms: 0,
      started_at: inicio,
    });

    passar(10);
    expect((await mudar("pausar", id, 1)).corpo.receipt.result).toBe("applied");
    expect(await andamento()).toMatchObject({
      version: 2,
      status: "pausada",
      accumulated_ms: 10 * MINUTO,
      started_at: null,
    });
    // O tempo parado não conta.
    passar(30);
    expect((await mudar("retomar", id, 2)).corpo.receipt.result).toBe("applied");
    passar(5);

    expect((await encerrar(id, 3, { page: 42 })).result).toBe("applied");
    expect(await andamento()).toBeNull();
    const registros = await historico(livro);
    expect(registros).toHaveLength(2);
    expect(registros[0]).toMatchObject({ id, page: 42, minutes: 15 });
    expect(await progresso(livro)).toMatchObject({ pagina: 42, minutos: 15 });
  });

  it("app fechado no meio: o tempo segue no serviço e há uma leitura por pessoa", async () => {
    const livro = await criarLivro();
    const outro = await criarLivro();
    const inicio = agora();
    const { id } = await iniciar(livro);
    passar(25);
    // Quem abre o app de novo reconstrói o cronômetro pelo que o serviço guardou.
    expect(await andamento()).toMatchObject({ id, status: "andando", started_at: inicio });

    const segunda = await iniciar(outro);
    expect(segunda.recibo).toMatchObject({
      result: "rejected",
      code: "leitura_em_andamento",
      message: "Já há uma leitura em andamento. Termine ou descarte antes de começar outra.",
    });
    expect((await encerrar(id, 1, { page: 30 })).result).toBe("applied");
    expect((await historico(livro))[0]).toMatchObject({ minutes: 25, page: 30 });
    expect(await historico(outro)).toHaveLength(1);
  });

  it("dois aparelhos começando juntos: só uma leitura fica", async () => {
    const livros = [await criarLivro(), await criarLivro()];
    const comecos = await Promise.all(livros.map((livro) => iniciar(livro)));
    expect(comecos.map(({ recibo }) => recibo.result).sort()).toEqual(["applied", "rejected"]);
    const [linha] = await ambiente.comoAdmin<{ abertas: number }>(
      "SELECT count(*)::int AS abertas FROM works WHERE owner_id = $1 AND reading_session IS NOT NULL",
      [a.titular],
    );
    expect(linha?.abertas).toBe(1);
  });

  it("envio repetido: não começa outra sessão nem soma o tempo de novo", async () => {
    const livro = await criarLivro();
    const id = ambiente.novoId();
    const comeco = a.envelope("iniciarSessaoDeLeitura", {
      entity_id: id,
      changes: campos({ work_id: livro }),
    });
    const primeiro = (await a.enviar(comeco)).corpo.receipt;
    passar(8);
    expect((await a.enviar(comeco)).corpo.receipt).toEqual(primeiro);
    expect(await andamento()).toMatchObject({ version: 1, accumulated_ms: 0 });

    const fim = envioDoFim(id, 1, { page: 20 });
    const recibo = (await a.enviar(fim)).corpo.receipt;
    expect(recibo.result).toBe("applied");
    passar(8);
    expect((await a.enviar(fim)).corpo.receipt).toEqual(recibo);
    // O envio atrasado do começo também não reabre a leitura encerrada.
    expect((await a.enviar(comeco)).corpo.receipt).toEqual(primeiro);
    expect(await andamento()).toBeNull();
    expect(await historico(livro)).toHaveLength(2);
    expect(await progresso(livro)).toMatchObject({ minutos: 8 });
  });

  it("app fechado no meio: o envio atrasado vale pela hora em que a pessoa tocou", async () => {
    const livro = await criarLivro();
    const { id } = await iniciar(livro);
    passar(20);
    const tocou = agora();
    passar(40);
    // O pedido de pausar ficou preso sem conexão e só saiu uma hora depois do começo.
    expect((await mudar("pausar", id, 1, { at: tocou })).corpo.receipt.result).toBe("applied");
    expect(await andamento()).toMatchObject({ accumulated_ms: 20 * MINUTO });
  });

  it("a hora informada não passa do presente nem volta antes do trecho em curso", async () => {
    const livro = await criarLivro();
    const { id } = await iniciar(livro);
    passar(10);
    await mudar("pausar", id, 1, { at: "2001-01-01T00:00:00.000Z" });
    expect(await andamento()).toMatchObject({ accumulated_ms: 0 });
    await mudar("retomar", id, 2);
    passar(3);
    await mudar("pausar", id, 3, { at: "2099-01-01T00:00:00.000Z" });
    expect(await andamento()).toMatchObject({ accumulated_ms: 3 * MINUTO });
  });

  it("aceita os minutos corrigidos pela pessoa e nunca grava menos de um", async () => {
    const livro = await criarLivro();
    const curta = await iniciar(livro);
    expect((await encerrar(curta.id, 1, { page: 11 })).result).toBe("applied");
    expect((await historico(livro))[0]).toMatchObject({ minutes: 1 });
    const esquecida = await iniciar(livro);
    passar(600);
    expect((await encerrar(esquecida.id, 1, { page: 12, minutes: 35 })).result).toBe("applied");
    expect((await historico(livro))[0]).toMatchObject({ minutes: 35 });
  });

  it("a página recusada no fim mantém a leitura aberta e o tempo", async () => {
    const livro = await criarLivro(200, 50);
    const { id } = await iniciar(livro);
    passar(12);
    expect(await encerrar(id, 1, { page: 999 })).toMatchObject({
      result: "rejected",
      code: "pagina_acima_do_total",
    });
    expect(await encerrar(id, 1, { page: 40 })).toMatchObject({
      result: "rejected",
      code: "confirmar_volta_de_paginas",
    });
    expect(await andamento()).toMatchObject({ version: 1, status: "andando" });
    expect(await historico(livro)).toHaveLength(1);
    expect((await encerrar(id, 1, { page: 40, confirmed_rewind: true })).result).toBe("applied");
    expect((await historico(livro))[0]).toMatchObject({ page: 40, minutes: 12 });
  });

  it("descarta sem registro, e excluir o livro leva a leitura em andamento", async () => {
    const livro = await criarLivro();
    const { id } = await iniciar(livro);
    const descarte = await a.comando("descartarSessaoDeLeitura", {
      entity_id: id,
      observed_version: 1,
      changes: { status: { seen: "andando", next: "descartada" } },
    });
    expect(descarte.corpo.receipt.result).toBe("applied");
    expect(await andamento()).toBeNull();
    expect(await historico(livro)).toHaveLength(1);

    await iniciar(livro);
    const resumo = (await a.consulta("resumoDaBiblioteca")).corpo.data;
    const exclusao = await a.comando("excluirObra", {
      entity_id: livro,
      observed_version: resumo.livros[0].version,
      changes: { deleted: { seen: false, next: true } },
    });
    expect(exclusao.corpo.receipt.result).toBe("applied");
    expect(await andamento()).toBeNull();
    const [linha] = await ambiente.comoAdmin<{ abertas: number }>(
      "SELECT count(*)::int AS abertas FROM works WHERE owner_id = $1 AND reading_session IS NOT NULL",
      [a.titular],
    );
    expect(linha?.abertas).toBe(0);
    expect((await iniciar(await criarLivro())).recibo.result).toBe("applied");
  });

  it("outra conta não vê nem encerra a leitura", async () => {
    const livro = await criarLivro();
    const { id } = await iniciar(livro);
    const b = await ambiente.pessoa();
    expect(await andamento(b)).toBeNull();
    for (const [nome, para] of [
      ["pausarSessaoDeLeitura", "pausada"],
      ["retomarSessaoDeLeitura", "andando"],
      ["encerrarSessaoDeLeitura", "concluida"],
      ["descartarSessaoDeLeitura", "descartada"],
    ] as const) {
      const resposta = await b.comando(nome, {
        entity_id: id,
        observed_version: 1,
        changes: {
          status: { seen: "andando", next: para },
          ...(para === "concluida" && {
            page: { seen: null, next: 11 },
            confirmed_rewind: { seen: null, next: false },
          }),
        },
      });
      expect([nome, resposta.corpo.receipt.code]).toEqual([nome, "nao_encontrado"]);
    }
    expect((await iniciar(livro, ambiente.novoId(), b)).recibo).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect(await andamento()).toMatchObject({ id, status: "andando" });
  });
});

it("versão no ar com banco novo: grava sem as colunas novas e a nova lê sem capa", async () => {
  const id = ambiente.novoId();
  // O que a versão publicada grava: a mesma inserção de antes desta migração.
  await ambiente.comoAdmin(
    `INSERT INTO works (owner_id,id,version,kind,title,page_count,created_at,changed_at,changed_channel)
     VALUES ($1,$2,1,'book','Livro da versão no ar',300,now(),now(),'web')`,
    [a.titular, id],
  );
  const { livros } = (await a.consulta("resumoDaBiblioteca")).corpo.data;
  expect(livros).toEqual([
    expect.objectContaining({ id, title: "Livro da versão no ar", cover_id: null, capa: null }),
  ]);
  expect(await andamento()).toBeNull();
});
