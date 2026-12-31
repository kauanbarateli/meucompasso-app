import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { abrirTarefas, criar } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

it("desfaz a conclusão preservando edição em outro campo", async () => {
  const id = await criar(ambiente, pessoa, { title: "Primeira versão" });
  const conclusao = await pessoa.comando("concluirTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  expect(conclusao.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  const outraEdicao = await pessoa.comando("editarTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { title: { seen: "Primeira versão", next: "Editada em outro aparelho" } },
  });
  expect(outraEdicao.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  const inverso = await pessoa.comando("reabrirTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { status: { seen: "done", next: "open" } },
  });
  expect(inverso.corpo.receipt).toMatchObject({ result: "applied" });
  expect((await pessoa.consulta("detalheDaTarefa", { id })).corpo.data).toMatchObject({
    title: "Editada em outro aparelho",
    status: "open",
    version: 4,
  });
});

it("não sobrescreve uma situação alterada depois da conclusão", async () => {
  const id = await criar(ambiente, pessoa, { title: "Com situação alterada" });
  await pessoa.comando("concluirTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  await pessoa.comando("reabrirTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { status: { seen: "done", next: "open" } },
  });
  await pessoa.comando("iniciarTarefa", {
    entity_id: id,
    observed_version: 3,
    changes: { status: { seen: "open", next: "in_progress" } },
  });
  const inverso = await pessoa.comando("reabrirTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { status: { seen: "done", next: "open" } },
  });
  expect(inverso.corpo.receipt).toMatchObject({ result: "conflict" });
  expect((await pessoa.consulta("detalheDaTarefa", { id })).corpo.data).toMatchObject({
    status: "in_progress",
    version: 4,
  });
});

it("ao reabrir limpa a data de conclusão e conserva a posição", async () => {
  const ancora = await criar(ambiente, pessoa, { title: "Âncora" });
  const id = await criar(ambiente, pessoa, { title: "Posicionada" });
  const mover = await pessoa.comando("moverTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: ancora },
      },
    },
  });
  expect(mover.corpo.receipt.result).toBe("applied");
  const lista = async () => (await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas;
  const antes = (await lista()).find((tarefa: { id: string }) => tarefa.id === id);
  expect(antes.position).toBeTruthy();
  const concluir = await pessoa.comando("concluirTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { status: { seen: "open", next: "done" } },
  });
  expect(concluir.corpo.receipt.result).toBe("applied");
  const concluida = (await lista()).find((tarefa: { id: string }) => tarefa.id === id);
  expect(concluida.completed_at).toBeTruthy();
  const reabrir = await pessoa.comando("reabrirTarefa", {
    entity_id: id,
    observed_version: 3,
    changes: { status: { seen: "done", next: "open" } },
  });
  expect(reabrir.corpo.receipt.result).toBe("applied");
  const aberta = (await lista()).find((tarefa: { id: string }) => tarefa.id === id);
  expect(aberta).toMatchObject({ status: "open", completed_at: null, position: antes.position });
});

it("não desfaz o movimento quando a tarefa passou para outra coluna", async () => {
  const id = await criar(ambiente, pessoa, { title: "Movimento concorrente" });
  const mover = (versao: number, origem: string, destino: string) =>
    pessoa.comando("moverTarefa", {
      entity_id: id,
      observed_version: versao,
      changes: {
        board_move: {
          seen: null,
          next: { source_column: origem, column: destino, before_id: null },
        },
      },
    });
  expect((await mover(1, "open", "done")).corpo.receipt.result).toBe("applied");
  expect((await mover(2, "done", "in_progress")).corpo.receipt.result).toBe("applied");
  expect((await mover(2, "done", "open")).corpo.receipt.result).toBe("conflict");
  expect((await pessoa.consulta("detalheDaTarefa", { id })).corpo.data).toMatchObject({
    status: "in_progress",
  });
});

it("a conclusão data a tarefa e o inverso limpa essa data", async () => {
  const id = await criar(ambiente, pessoa, { title: "Data sintética" });
  await pessoa.comando("concluirTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  const lista = async () => (await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas;
  expect(
    (await lista()).find((tarefa: { id: string }) => tarefa.id === id).completed_at,
  ).toBeTruthy();
  await pessoa.comando("reabrirTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { status: { seen: "done", next: "open" } },
  });
  expect(
    (await lista()).find((tarefa: { id: string }) => tarefa.id === id).completed_at,
  ).toBeNull();
});
