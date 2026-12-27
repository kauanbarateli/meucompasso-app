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

it("preserva a conclusão de outro aparelho ao reordenar na coluna observada", async () => {
  const ancora = await criar(ambiente, pessoa, { title: "Âncora" });
  const id = await criar(ambiente, pessoa, { title: "Tarefa" });
  const concluida = await pessoa.comando("concluirTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  expect(concluida.corpo.receipt.result).toBe("applied");
  const antes = (await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas.find(
    (t: { id: string }) => t.id === id,
  );
  const movimento = await pessoa.comando("moverTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: ancora },
      },
    },
  });
  expect(movimento.corpo.receipt.result).toBe("applied");
  const depois = (await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas.find(
    (t: { id: string }) => t.id === id,
  );
  expect(depois.status).toBe("done");
  expect(depois.completed_at).toBe(antes.completed_at);
});
