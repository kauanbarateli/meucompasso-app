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

describe("consulta de tarefas de Seu dia", () => {
  it("devolve seis por ordem, sem misturar contas, e repõe após concluir", async () => {
    const b = await ambiente.pessoa();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++)
      ids.push(
        await criar(ambiente, a, {
          title: `Tarefa ${i}`,
          due_on: i === 0 ? "2026-03-15" : "2026-03-16",
          due_time: i === 0 ? null : `${String(10 + i).padStart(2, "0")}:00`,
        }),
      );
    await criar(ambiente, b, { title: "De outra conta", due_on: "2026-03-15" });
    const antes = (await a.consulta("tarefasDoSeuDia")).corpo.data;
    expect(antes.tarefas.map((linha: { id: string }) => linha.id)).toEqual(ids.slice(0, 6));
    expect((await b.consulta("tarefasDoSeuDia")).corpo.data.tarefas).toHaveLength(1);
    await a.comando("concluirTarefa", {
      entity_id: ids[0],
      observed_version: 1,
      changes: { status: { seen: "open", next: "done" } },
    });
    expect(
      (await a.consulta("tarefasDoSeuDia")).corpo.data.tarefas.map(
        (linha: { id: string }) => linha.id,
      ),
    ).toEqual(ids.slice(1));
  });
});
