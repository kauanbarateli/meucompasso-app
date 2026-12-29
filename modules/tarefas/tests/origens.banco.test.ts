import { identificador } from "@app/base/identificadores";
import { diaCivil } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ordenarColunaDoQuadro, type Tarefa } from "../dominio.ts";
import { criarTarefasNoServidor, type OrigemDeTarefas } from "../servidor.ts";
import { criar } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
let titular: string;
let posicaoExterna: string | undefined;
const externa = {
  id: identificador("01000000-0000-7000-8000-000000000008"),
  title: "Externa sintética",
  description: "",
  due_on: diaCivil("2026-03-16"),
  status: "open" as const,
  version: 1,
  completed_at: null,
};
const origens: OrigemDeTarefas[] = [
  {
    id: "externa",
    nome: "Origem de teste",
    async listar(contexto) {
      return contexto.titular === titular
        ? [
            {
              tarefa: { ...externa, ...(posicaoExterna && { position: posicaoExterna }) },
              situacaoOriginal: "Aberta",
            },
          ]
        : [];
    },
    async gravarPosicoes(contexto, posicoes) {
      if (contexto.titular !== titular) throw new Error("Titular incorreto.");
      const posicao = posicoes.find(({ id }) => id === externa.id);
      if (posicao) posicaoExterna = posicao.position;
    },
  },
  {
    id: "falha",
    nome: "Origem indisponível",
    async listar() {
      throw new Error("não revelar");
    },
  },
];
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, criarTarefasNoServidor(origens)],
    conta: contaNoServidor,
  });
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
  titular = pessoa.titular;
  posicaoExterna = undefined;
  await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
});
afterAll(() => ambiente?.fechar());

async function loteComOrigemNaTransacao(listar: OrigemDeTarefas["listar"]) {
  const api = criarApi({
    ...ambiente.fontes,
    modulos: [
      contaNoServidor,
      criarTarefasNoServidor([{ id: "banco", nome: "No banco", naTransacao: true, listar }]),
    ],
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/lote-de-consultas`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ consultas: [{ nome: "listaDeTarefas" }, { nome: "minhaConta" }] }),
    }),
  );
  expect(resposta.status).toBe(200);
  const { data } = (await resposta.json()) as { data: { error?: { code: string } }[] };
  return data.map((item) => item.error?.code ?? "ok");
}

it("a falha do banco numa origem que usa a transação do pedido não derruba o lote", async () => {
  // Engolido o erro, a transação seguiria abortada e levaria todas as consultas do lote.
  expect(
    await loteComOrigemNaTransacao(async ({ banco }) => {
      if (banco) await sql`SELECT * FROM tabela_que_nao_existe`.execute(banco);
      return [];
    }),
  ).toEqual(["indisponivel", "ok"]);
  // Dado que não se lê não toca a transação: só a origem fica de fora.
  expect(
    await loteComOrigemNaTransacao(async () => {
      throw new Error("Dado sintético ilegível.");
    }),
  ).toEqual(["ok", "ok"]);
});

it("inclui origem registrada na lista e no painel sem perder a tarefa própria", async () => {
  await criar(ambiente, pessoa, { title: "Própria sintética", due_on: "2026-03-16" });
  const lista = await pessoa.consulta("listaDeTarefas");
  expect(lista.status).toBe(200);
  expect(lista.corpo.data.tarefas).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: "Própria sintética" }),
      expect.objectContaining({
        title: "Externa sintética",
        source: { id: "externa", name: "Origem de teste", original_status: "Aberta" },
      }),
    ]),
  );
  expect(lista.corpo.data.sources).toEqual(
    expect.arrayContaining([{ id: "externa", name: "Origem de teste" }]),
  );
  const hoje = await pessoa.consulta("tarefasDeHoje");
  expect(hoje.status).toBe(200);
  expect(hoje.corpo.data.tarefas).toEqual(
    expect.arrayContaining([expect.objectContaining({ title: "Externa sintética" })]),
  );
});

it("a projeção de outra conta não aparece", async () => {
  const outra = await ambiente.pessoa();
  await aceitar(ambiente.banco, outra.titular, { privacidade: 1, termos: 1 });
  const lista = await outra.consulta("listaDeTarefas");
  expect(lista.corpo.data.tarefas).toEqual([]);
});

it("redistribui tarefa pessoal e origem na mesma coluna e publica a posição pessoal", async () => {
  const anterior = await criar(ambiente, pessoa, { title: "Pessoal anterior" });
  const movida = await criar(ambiente, pessoa, { title: "Pessoal movida" });
  posicaoExterna = "00000000000000000000000000000011";
  await ambiente.comoAdmin(
    "INSERT INTO task_positions (owner_id, task_id, position) VALUES ($1, $2, '00000000000000000000000000000010')",
    [pessoa.titular, anterior],
  );
  const ultimo = await ambiente.comoAdmin<{ numero: string }>(
    "SELECT last_change::text AS numero FROM change_counters WHERE owner_id = $1",
    [pessoa.titular],
  );
  const inicio = Number(ultimo[0]?.numero);
  const resposta = await pessoa.comando("moverTarefa", {
    entity_id: movida,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: externa.id },
      },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  const resultado = await pessoa.consulta("listaDeTarefas");
  const tarefas = resultado.corpo.data.tarefas as Tarefa[];
  expect(ordenarColunaDoQuadro(tarefas, "open").map(({ id }) => id)).toEqual([
    anterior,
    movida,
    externa.id,
  ]);
  expect(posicaoExterna).not.toBe("00000000000000000000000000000011");
  expect(tarefas.find(({ id }) => id === anterior)?.version).toBe(1);
  const diario = await ambiente.comoAdmin<{ entity_id: string; entity_version: number }>(
    "SELECT entity_id, entity_version FROM change_log WHERE owner_id = $1 AND change_number > $2 ORDER BY change_number",
    [pessoa.titular, inicio],
  );
  expect(diario).toEqual([
    expect.objectContaining({ entity_id: movida, entity_version: 2 }),
    expect.objectContaining({ entity_id: anterior, entity_version: 1 }),
  ]);
});

it("reordenar uma tarefa pessoal preserva conclusão concorrente com origem registrada", async () => {
  const id = await criar(ambiente, pessoa, { title: "Pessoal" });
  const concluida = await pessoa.comando("concluirTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  expect(concluida.corpo.receipt.result).toBe("applied");
  const movimento = await pessoa.comando("moverTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: externa.id },
      },
    },
  });
  expect(movimento.corpo.receipt.result).toBe("applied");
  const lista = await pessoa.consulta("listaDeTarefas");
  expect(lista.corpo.data.tarefas.find((tarefa: Tarefa) => tarefa.id === id)).toMatchObject({
    status: "done",
  });
});

it("movimentos pessoais concorrentes para colunas diferentes conflitam com origem registrada", async () => {
  const id = await criar(ambiente, pessoa, { title: "Pessoal" });
  const pedir = (column: "done" | "in_progress") =>
    pessoa.comando("moverTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: {
        board_move: { seen: null, next: { source_column: "open", column, before_id: null } },
      },
    });
  const resultados = await Promise.all([pedir("done"), pedir("in_progress")]);
  expect(resultados.map(({ corpo }) => corpo.receipt.result).sort()).toEqual([
    "applied",
    "conflict",
  ]);
});

it("não manda para o fim quando a origem da âncora não responde", async () => {
  const movida = await criar(ambiente, pessoa, { title: "Pessoal" });
  const resposta = await pessoa.comando("moverTarefa", {
    entity_id: movida,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: {
          source_column: "open",
          column: "open",
          before_id: "01000000-0000-7000-8000-000000000099",
        },
      },
    },
  });
  expect(resposta.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "indisponivel",
    message: expect.stringContaining("Tente de novo"),
  });
  const lista = await pessoa.consulta("listaDeTarefas");
  expect(lista.corpo.data.tarefas.find((tarefa: Tarefa) => tarefa.id === movida)).toMatchObject({
    version: 1,
    status: "open",
  });
  const posicoes = await ambiente.comoAdmin(
    "SELECT task_id FROM task_positions WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect(posicoes).toEqual([]);
});
