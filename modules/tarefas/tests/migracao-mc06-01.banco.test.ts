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

it("mantém valores padrão para criação antiga e aceita novas situações e hora com dia", async () => {
  const id = await criar(ambiente, pessoa, { title: "Tarefa antiga" });
  const [antes] = await ambiente.comoAdmin<{
    due_time: string | null;
    deleted_at: Date | null;
    description: string;
  }>("SELECT due_time::text, deleted_at, description FROM tasks WHERE owner_id = $1 AND id = $2", [
    pessoa.titular,
    id,
  ]);
  expect(antes).toEqual({ due_time: null, deleted_at: null, description: "" });
  for (const status of ["in_progress", "paused", "cancelled"]) {
    await ambiente.comoAdmin(
      "UPDATE tasks SET status = $1, due_on = '2026-03-16', due_time = '08:30' WHERE owner_id = $2 AND id = $3",
      [status, pessoa.titular, id],
    );
  }
});

it("o banco recusa hora sem dia e situações desconhecidas", async () => {
  const id = await criar(ambiente, pessoa, {});
  await expect(
    ambiente.comoAdmin(
      "UPDATE tasks SET due_on = NULL, due_time = '08:30' WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, id],
    ),
  ).rejects.toThrow();
  await expect(
    ambiente.comoAdmin("UPDATE tasks SET status = 'desconhecida' WHERE owner_id = $1 AND id = $2", [
      pessoa.titular,
      id,
    ]),
  ).rejects.toThrow();
});
