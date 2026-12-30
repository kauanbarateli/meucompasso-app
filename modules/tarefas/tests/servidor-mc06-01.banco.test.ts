import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { abrirTarefas, criar } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

describe("situações, exclusão e restauração", () => {
  it("controla as situações pelo estado gravado e aceita repetir o destino", async () => {
    const id = await criar(ambiente, a, {});
    const mudar = (command: string, seen: string, next: string, observed_version: number) =>
      a.comando(command, { entity_id: id, observed_version, changes: { status: { seen, next } } });
    expect((await mudar("pausarTarefa", "open", "paused", 1)).corpo.receipt.result).toBe(
      "rejected",
    );
    expect((await mudar("iniciarTarefa", "open", "in_progress", 1)).corpo.receipt.result).toBe(
      "applied",
    );
    expect((await mudar("pausarTarefa", "in_progress", "paused", 2)).corpo.receipt.result).toBe(
      "applied",
    );
    expect((await mudar("concluirTarefa", "paused", "done", 3)).corpo.receipt.result).toBe(
      "applied",
    );
    expect((await mudar("concluirTarefa", "paused", "done", 3)).corpo.receipt.result).toBe(
      "applied",
    );
  });
  it("exclui sem apagar, restaura com after e mantém identificador e versão", async () => {
    const id = await criar(ambiente, a, { title: "Para restaurar" });
    const exclusao = a.envelope("excluirTarefa", { entity_id: id, observed_version: 1 });
    expect((await a.enviar(exclusao)).corpo.receipt).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect((await a.consulta("detalheDaTarefa", { id })).status).toBe(404);
    const restaurada = await a.comando("restaurarTarefa", {
      entity_id: id,
      after: exclusao.operation_id,
      observed_version: null,
      changes: { deleted: { seen: true, next: false } },
    });
    expect(restaurada.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    expect((await a.consulta("detalheDaTarefa", { id })).corpo.data).toMatchObject({
      id,
      version: 3,
      title: "Para restaurar",
    });
  });
  it("não permite restaurar por outra conta nem após 30 dias", async () => {
    const b = await ambiente.pessoa();
    const id = await criar(ambiente, a, {});
    await a.comando("excluirTarefa", { entity_id: id, observed_version: 1 });
    const restaurar = (p: Pessoa) =>
      p.comando("restaurarTarefa", {
        entity_id: id,
        observed_version: 2,
        changes: { deleted: { seen: true, next: false } },
      });
    expect((await restaurar(b)).corpo.receipt).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    ambiente.relogio.avancar(30 * 24 * 60 * 60 * 1000);
    expect((await restaurar(a)).corpo.receipt).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  });
});

it("filtra canceladas e excluídas sem misturar contas", async () => {
  const b = await ambiente.pessoa();
  const cancelada = await criar(ambiente, a, { title: "Cancelada" });
  const excluida = await criar(ambiente, a, { title: "Excluída" });
  await criar(ambiente, b, { title: "De outra conta" });
  await a.comando("cancelarTarefa", {
    entity_id: cancelada,
    observed_version: 1,
    changes: { status: { seen: "open", next: "cancelled" } },
  });
  await a.comando("excluirTarefa", { entity_id: excluida, observed_version: 1 });
  const filtro = async (status: string) =>
    (await a.consulta("listaDeTarefas", { status })).corpo.data.tarefas.map(
      (t: { id: string }) => t.id,
    );
  expect(await filtro("cancelled")).toEqual([cancelada]);
  expect(await filtro("deleted")).toEqual([excluida]);
  expect((await b.consulta("listaDeTarefas", { status: "deleted" })).corpo.data.tarefas).toEqual(
    [],
  );
});

it("inclui tarefas atrasadas em andamento e pausadas na leitura do dia", async () => {
  const id = await criar(ambiente, a, { title: "Atrasada", due_on: "2026-03-15" });
  await a.comando("iniciarTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: "open", next: "in_progress" } },
  });
  const hoje = await a.consulta("tarefasDeHoje");
  expect(hoje.corpo.data.tarefas).toEqual(
    expect.arrayContaining([expect.objectContaining({ id, atrasada: true })]),
  );
  await a.comando("pausarTarefa", {
    entity_id: id,
    observed_version: 2,
    changes: { status: { seen: "in_progress", next: "paused" } },
  });
  const pausada = await a.consulta("tarefasDeHoje");
  expect(pausada.corpo.data.tarefas).toEqual(
    expect.arrayContaining([expect.objectContaining({ id, atrasada: true })]),
  );
});
