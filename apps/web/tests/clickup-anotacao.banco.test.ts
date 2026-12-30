import { criarClickupNoServidor } from "@app/clickup/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";

const clickup = criarClickupNoServidor();
let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor, clickup] });
});
afterAll(() => ambiente?.fechar());

it("a anotação particular é versionada, isolada, exportada e excluída só com sua conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const tarefaA = ambiente.novoId(),
    tarefaB = ambiente.novoId();
  for (const [pessoa, tarefa] of [
    [a, tarefaA],
    [b, tarefaB],
  ] as const) {
    await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
    await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      sql`
      INSERT INTO clickup_task_links (owner_id, id, workspace_id, external_id)
      VALUES (${pessoa.titular}, ${tarefa}, 'espaco', ${tarefa})`.execute(banco),
    );
    const recibo = await pessoa.comando("salvarAnotacaoClickUp", {
      entity_id: tarefa,
      observed_version: 1,
      changes: { text: { seen: "", next: `Anotação de ${tarefa}` } },
    });
    expect(recibo.corpo.receipt.result).toBe("applied");
  }
  expect((await a.consulta("anotacaoClickUp", { tarefa: tarefaA })).corpo.data).toMatchObject({
    text: `Anotação de ${tarefaA}`,
    version: 2,
  });
  expect((await b.consulta("anotacaoClickUp", { tarefa: tarefaA })).status).toBe(404);
  const tentativa = await b.comando("salvarAnotacaoClickUp", {
    entity_id: tarefaA,
    observed_version: 2,
    changes: { text: { seen: `Anotação de ${tarefaA}`, next: "Tentativa sintética" } },
  });
  expect(tentativa.corpo.receipt.result).not.toBe("applied");
  expect((await a.consulta("anotacaoClickUp", { tarefa: tarefaA })).corpo.data.text).toBe(
    `Anotação de ${tarefaA}`,
  );
  const exportar = clickup.dadosDaConta.exportar;
  if (!exportar) throw new Error("Falta exportação da conta.");
  const exportada = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    exportar({
      banco,
      titular: a.titular,
      fuso: "UTC",
      agora: ambiente.relogio.agora(),
    } as Contexto),
  );
  expect(JSON.stringify(exportada)).toContain(`Anotação de ${tarefaA}`);
  expect(JSON.stringify(exportada)).not.toContain(`Anotação de ${tarefaB}`);
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    clickup.dadosDaConta.excluirDoTitular({ banco, titular: a.titular } as Contexto),
  );
  expect((await a.consulta("anotacaoClickUp", { tarefa: tarefaA })).status).toBe(404);
  expect((await b.consulta("anotacaoClickUp", { tarefa: tarefaB })).corpo.data).toMatchObject({
    text: `Anotação de ${tarefaB}`,
  });
});
