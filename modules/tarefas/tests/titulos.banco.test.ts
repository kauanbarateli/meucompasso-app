import { fuso } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { lerTitulosDeTarefas } from "../servidor.ts";
import { abrirTarefas, criar } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
afterAll(() => ambiente?.fechar());

function de<T>(pessoa: Pessoa, consultar: (contexto: Contexto) => Promise<T>) {
  return ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    consultar({
      banco,
      titular: pessoa.titular,
      fuso: fuso("UTC"),
      agora: ambiente.relogio.agora(),
    }),
  );
}

it("responde vazio sem precisar de uma transação", async () => {
  expect(await lerTitulosDeTarefas({} as Contexto, [])).toEqual(new Map());
});

it("lê apenas títulos visíveis do titular, incluindo concluídas e restauradas", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const ativa = await criar(ambiente, a, { title: "Título sintético de A" });
  const feita = await criar(ambiente, a, { title: "Concluída de A" });
  const alheia = await criar(ambiente, b, { title: "Título de B" });
  const ausente = ambiente.novoId();
  await a.comando("concluirTarefa", {
    entity_id: feita,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });

  expect(
    await de(b, (contexto) => lerTitulosDeTarefas(contexto, [ativa, feita, ausente, alheia])),
  ).toEqual(new Map([[alheia, "Título de B"]]));
  expect(
    await de(a, (contexto) => lerTitulosDeTarefas(contexto, [ativa, ativa, feita, alheia])),
  ).toEqual(
    new Map([
      [ativa, "Título sintético de A"],
      [feita, "Concluída de A"],
    ]),
  );

  const exclusao = await a.comando("excluirTarefa", { entity_id: ativa, observed_version: 1 });
  expect(exclusao.corpo.receipt.result).toBe("applied");
  expect(await de(a, (contexto) => lerTitulosDeTarefas(contexto, [ativa, feita]))).toEqual(
    new Map([[feita, "Concluída de A"]]),
  );
  const restauracao = await a.comando("restaurarTarefa", {
    entity_id: ativa,
    observed_version: 2,
    changes: { deleted: { seen: true, next: false } },
  });
  expect(restauracao.corpo.receipt.result).toBe("applied");
  expect(await de(a, (contexto) => lerTitulosDeTarefas(contexto, [ativa]))).toEqual(
    new Map([[ativa, "Título sintético de A"]]),
  );
});

it("limita a consulta aos primeiros 500 identificadores únicos", async () => {
  const pessoa = await ambiente.pessoa();
  const id = await criar(ambiente, pessoa, { title: "Título no limite" });
  const ausentes = Array.from({ length: 500 }, () => ambiente.novoId());

  const consultar = (ids: Parameters<typeof lerTitulosDeTarefas>[1]) =>
    de(pessoa, (contexto) => lerTitulosDeTarefas(contexto, ids));
  const repetido = ambiente.novoId();
  expect(await consultar([...ausentes, id])).toEqual(new Map());
  expect(await consultar([...ausentes.slice(0, 498), repetido, repetido, id])).toEqual(
    new Map([[id, "Título no limite"]]),
  );
});
