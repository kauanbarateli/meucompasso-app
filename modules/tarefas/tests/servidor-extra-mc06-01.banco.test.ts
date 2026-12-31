import type { Contexto } from "@app/servidor/modulo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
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

it("guarda hora com dia, limpa hora ao remover dia e recusa hora isolada", async () => {
  const id = await criar(ambiente, pessoa, { due_on: "2026-03-16", due_time: "08:30" });
  let detalhe = (await pessoa.consulta("detalheDaTarefa", { id })).corpo.data;
  expect(detalhe).toMatchObject({ due_on: "2026-03-16", due_time: "08:30" });
  const isolada = await pessoa.comando("editarTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { due_time: { seen: "08:30", next: "09:00" } },
  });
  expect(isolada.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  const limpar = await pessoa.comando("editarTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { due_on: { seen: "2026-03-16", next: null } },
  });
  expect(limpar.corpo.receipt.result).toBe("applied");
  detalhe = (await pessoa.consulta("detalheDaTarefa", { id })).corpo.data;
  expect(detalhe).toMatchObject({ due_on: null, due_time: null });
});

it("exporta a excluída, apaga na exclusão da conta e permite restauração repetida", async () => {
  const id = await criar(ambiente, pessoa, {
    title: "Sintética",
    due_on: "2026-03-20",
    due_time: "08:30",
  });
  await pessoa.comando("excluirTarefa", { entity_id: id, observed_version: 1 });
  const comoPessoa = <T>(acao: "exportar" | "excluirDoTitular") =>
    ambiente.banco.comoPessoa(
      pessoa.titular,
      async (banco) =>
        (await tarefasNoServidor.dadosDaConta[acao]({
          banco,
          titular: pessoa.titular,
          fuso: "UTC",
          agora: ambiente.relogio.agora(),
        } as Contexto)) as T,
    );
  const parte = tarefasNoServidor.dadosDaConta.partesAdicionais?.find(
    ({ tipo }) => tipo === "tarefas",
  );
  if (!parte) throw new Error("Falta a parte paginada de tarefas.");
  const pagina = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    parte.ler(
      { banco, titular: pessoa.titular, fuso: "UTC", agora: ambiente.relogio.agora() } as Contexto,
      null,
      100,
    ),
  );
  const exportado = await tarefasDaCopia(ambiente, pessoa);
  expect(pagina.linhas).toEqual(exportado);
  expect(exportado).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id,
        due_on: "2026-03-20",
        due_time: "08:30",
        deleted_at: expect.any(Date),
      }),
    ]),
  );
  const restaurar = () =>
    pessoa.comando("restaurarTarefa", {
      entity_id: id,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
  expect((await restaurar()).corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect((await restaurar()).corpo.receipt).toMatchObject({ result: "applied", version: 4 });
  await pessoa.comando("excluirTarefa", { entity_id: id, observed_version: 4 });
  await comoPessoa("excluirDoTitular");
  expect(await tarefasDaCopia(ambiente, pessoa)).toEqual([]);
  expect(await comoPessoa("exportar")).toEqual({ posicoes: [] });
});
