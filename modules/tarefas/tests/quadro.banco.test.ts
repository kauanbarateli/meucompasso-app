import type { Id } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type ColunaDoQuadro, ordenarColunaDoQuadro, type Tarefa } from "../dominio.ts";
import { tarefasNoServidor } from "../servidor.ts";
import { abrirTarefas, criar, tarefasDaCopia } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const mover = (p: Pessoa, id: string, coluna: ColunaDoQuadro, antesDe: string | null = null) =>
  p.comando("moverTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: coluna, before_id: antesDe },
      },
    },
  });

async function lerLista(p: Pessoa): Promise<Tarefa[]> {
  const resposta = await p.consulta("listaDeTarefas");
  expect(resposta.status).toBe(200);
  return resposta.corpo.data.tarefas;
}

it("ordena dois cartões movidos simultaneamente da mesma conta", async () => {
  const ancora = await criar(ambiente, pessoa, { title: "Âncora" });
  const uma = await criar(ambiente, pessoa, { title: "Primeira candidata" });
  const outra = await criar(ambiente, pessoa, { title: "Outra candidata" });
  const execucoes = await Promise.all([
    mover(pessoa, uma, "open", ancora),
    mover(pessoa, outra, "open", ancora),
  ]);

  expect(execucoes.map(({ corpo }) => corpo.receipt.result)).toEqual(["applied", "applied"]);
  const emOrdem = execucoes
    .map(({ corpo }) => corpo.receipt)
    .sort((a, b) => a.change_number - b.change_number)
    .map(({ entity_id }) => entity_id);
  const lerQuadro = async () =>
    ordenarColunaDoQuadro(await lerLista(pessoa), "open").map(({ id }) => id);
  expect(await Promise.all([lerQuadro(), lerQuadro()])).toEqual([
    [...emOrdem, ancora],
    [...emOrdem, ancora],
  ]);
});

it("o primeiro movimento para outra coluna vale e o segundo recebe conflito", async () => {
  const id = await criar(ambiente, pessoa, { due_on: "2026-03-16", due_time: "10:30" });
  const respostas = await Promise.all([
    mover(pessoa, id, "in_progress"),
    mover(pessoa, id, "done"),
  ]);
  const recibos = respostas.map(({ corpo }) => corpo.receipt);
  expect(recibos.map(({ result }) => result).sort()).toEqual(["applied", "conflict"]);
  const aplicada = recibos.findIndex(({ result }) => result === "applied");
  const recusada = recibos.find(({ result }) => result === "conflict");
  expect(recusada).toMatchObject({ conflicts: [{ field: "board_move" }], version: 2 });
  const destino = aplicada === 0 ? "in_progress" : "done";
  expect(await lerLista(pessoa)).toMatchObject([
    { id, status: destino, due_on: "2026-03-16", due_time: "10:30", version: 2 },
  ]);
  const hoje = (await pessoa.consulta("tarefasDeHoje")).corpo.data;
  expect(hoje).toMatchObject({
    tarefas: [{ id, status: destino, version: 2 }],
    abertas: destino === "done" ? 0 : 1,
    concluidas: destino === "done" ? 1 : 0,
  });
});

it("mantém a preferência até a exclusão definitiva e exporta a ordem como número", async () => {
  const antiga = await criar(ambiente, pessoa, {});
  const movida = await criar(ambiente, pessoa, {});
  expect((await mover(pessoa, movida, "open", antiga)).corpo.receipt.result).toBe("applied");

  const executar = <T>(
    acao: (contexto: Parameters<typeof tarefasNoServidor.dadosDaConta.exportar>[0]) => Promise<T>,
  ) =>
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      acao({
        banco,
        titular: pessoa.titular,
        agora: ambiente.relogio.agora(),
        fuso: fuso("UTC"),
      }),
    );
  const exportado = await executar(tarefasNoServidor.dadosDaConta.exportar);
  expect(exportado).toMatchObject({ posicoes: [{ task_id: movida, order: 1 }] });
  expect(JSON.stringify(exportado)).not.toContain('"position"');

  const posicoes = () =>
    ambiente.comoAdmin<{ task_id: Id }>(
      "SELECT task_id FROM public.task_positions WHERE owner_id = $1",
      [pessoa.titular],
    );
  const apagada = await pessoa.comando("excluirTarefa", { entity_id: movida, observed_version: 2 });
  expect(apagada.corpo.receipt.result).toBe("applied");
  expect(await posicoes()).toEqual([{ task_id: movida }]);

  const limpeza = tarefasNoServidor.excluidos;
  if (!limpeza) throw new Error("Falta a limpeza de tarefas excluídas.");
  await executar((contexto) => limpeza.apagarAnteriores(contexto, contexto.agora));
  expect(await posicoes()).toEqual([{ task_id: movida }]);

  await executar((contexto) => {
    const depoisDaExclusao = instante(new Date(Date.parse(contexto.agora) + 1).toISOString());
    return limpeza.apagarAnteriores(contexto, depoisDaExclusao);
  });
  expect(await posicoes()).toEqual([]);
  const todasDepoisDaLimpeza = await tarefasDaCopia(ambiente, pessoa);
  expect(todasDepoisDaLimpeza).toMatchObject([{ id: antiga }]);
  const parteDeTarefas = tarefasNoServidor.dadosDaConta.partesAdicionais?.find(
    ({ tipo }) => tipo === "tarefas",
  );
  if (!parteDeTarefas) throw new Error("Falta a parte paginada de tarefas.");
  const depoisDaLimpeza = await executar((contexto) => parteDeTarefas.ler(contexto, null, 100));
  expect(depoisDaLimpeza.linhas).toMatchObject([{ id: antiga }]);

  expect((await mover(pessoa, antiga, "open")).corpo.receipt.result).toBe("applied");
  expect(await posicoes()).toEqual([{ task_id: antiga }]);
  await executar(tarefasNoServidor.dadosDaConta.excluirDoTitular);
  expect(await posicoes()).toEqual([]);
});

it("publica a redistribuição no diário sem alterar a versão dos demais cartões", async () => {
  const a = await criar(ambiente, pessoa, { title: "Primeira" });
  const b = await criar(ambiente, pessoa, { title: "Segunda" });
  const movida = await criar(ambiente, pessoa, { title: "Movida" });
  const fora = await criar(ambiente, pessoa, { title: "Outra coluna" });
  expect((await mover(pessoa, fora, "done")).corpo.receipt.result).toBe("applied");
  await ambiente.comoAdmin(
    `INSERT INTO task_positions (owner_id, task_id, position) VALUES
      ($1, $2, '00000000000000000000000000000001'),
      ($1, $3, '00000000000000000000000000000002'),
      ($1, $4, '00000000000000000000000000000001')
     ON CONFLICT (owner_id, task_id) DO UPDATE SET position = EXCLUDED.position`,
    [pessoa.titular, a, b, fora],
  );
  const antes = await lerLista(pessoa);
  const ultima = await ambiente.comoAdmin<{ numero: string }>(
    "SELECT last_change::text AS numero FROM change_counters WHERE owner_id = $1",
    [pessoa.titular],
  );
  const inicio = Number(ultima[0]?.numero);
  const resposta = await mover(pessoa, movida, "open", b);
  expect(resposta.corpo.receipt.result).toBe("applied");
  const diario = await ambiente.comoAdmin<{
    change_number: string;
    entity_id: string;
    entity_version: number;
    operation_id: string;
  }>(
    "SELECT change_number::text, entity_id, entity_version, operation_id FROM change_log WHERE owner_id = $1 AND change_number > $2 ORDER BY change_number",
    [pessoa.titular, inicio],
  );
  expect(diario.map((item) => Number(item.change_number))).toEqual([
    inicio + 1,
    inicio + 2,
    inicio + 3,
  ]);
  expect(new Set(diario.map((item) => item.entity_id))).toEqual(new Set([a, b, movida]));
  expect(diario.every((item) => item.operation_id === resposta.corpo.receipt.operation_id)).toBe(
    true,
  );
  expect(
    diario.filter((item) => item.entity_id !== movida).map((item) => item.entity_version),
  ).toEqual([1, 1]);
  const depois = await lerLista(pessoa);
  for (const id of [a, b, fora]) {
    expect(depois.find((item) => item.id === id)?.version).toBe(
      antes.find((item) => item.id === id)?.version,
    );
  }
  expect(depois.find((item) => item.id === fora)?.position).toBe(
    antes.find((item) => item.id === fora)?.position,
  );
  expect(ordenarColunaDoQuadro(depois, "open").map((item) => item.id)).toEqual([a, movida, b]);
});

it("recusa uma redistribuição de mais de 500 cartões sem gravar posições", async () => {
  const movida = await criar(ambiente, pessoa, { title: "Movida" });
  await ambiente.comoAdmin(
    `WITH inseridas AS (
       INSERT INTO tasks (owner_id, id, title, created_at, changed_at, changed_channel)
       SELECT $1, gen_random_uuid(), 'Sintética', now(), now(), 'web'
       FROM generate_series(1, 500)
       RETURNING id
     )
     INSERT INTO task_positions (owner_id, task_id, position)
     SELECT $1, id, lpad(to_hex(row_number() OVER (ORDER BY id)), 32, '0') FROM inseridas`,
    [pessoa.titular],
  );
  const posicoes = () =>
    ambiente.comoAdmin<{ task_id: string; position: string }>(
      "SELECT task_id, position FROM task_positions WHERE owner_id = $1 ORDER BY position",
      [pessoa.titular],
    );
  const antes = await posicoes();
  const ancora = antes[1]?.task_id;
  if (!ancora) throw new Error("Falta a âncora da coluna sintética.");
  const resposta = await mover(pessoa, movida, "open", ancora);
  expect(resposta.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "limite_redistribuicao",
  });
  expect(await posicoes()).toEqual(antes);
  expect((await lerLista(pessoa)).find((item) => item.id === movida)?.version).toBe(1);
});
