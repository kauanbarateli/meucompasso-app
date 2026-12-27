import { strict as assert } from "node:assert";
import { test } from "vitest";
import { regraBase } from "../base.ts";
import { avaliar } from "../medidor.ts";
import { reunioes } from "../reunioes.ts";

test("a regra de base pega compromisso dito com Eu ou Vou", () => {
  const r = regraBase("Ana: Eu reviso o mapa até sexta. Tá, vou ligar amanhã. Pode ser.");
  assert.deepEqual(
    r.tarefas.map((t) => [t.responsavel, t.prazo]),
    [
      ["Ana", "sexta"],
      ["Ana", "amanhã"],
    ],
  );
});

for (const reuniao of reunioes.filter((r) => r.tarefas.length)) {
  test(`a regra sem IA acerta menos de 40% em ${reuniao.id}`, async () => {
    const r = await avaliar(reuniao, async () => JSON.stringify(regraBase(reuniao.transcricao)));
    assert.ok(
      r.encontradas / reuniao.tarefas.length < 0.4,
      `${r.encontradas}/${reuniao.tarefas.length}, inventadas ${r.inventadas}`,
    );
  });
}
