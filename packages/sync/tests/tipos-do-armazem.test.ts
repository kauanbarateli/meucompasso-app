import { armazemPersistente, estadoVazio, transacaoSobre } from "@app/sync/armazem";
import { expect, it } from "vitest";
import { armazemDoMac } from "./armazem-do-mac.ts";

it("separa registros de tipos diferentes com o mesmo identificador", () => {
  const tx = transacaoSobre(estadoVazio());
  const entity_id = "01990000-0000-7000-8000-000000000001";
  tx.gravar({ type: "primeiro", entity_id, version: 1, fields: { nome: "A" } });
  tx.gravar({ type: "segundo", entity_id, version: 1, fields: { nome: "B" } });
  expect(tx.registros()).toHaveLength(2);
  expect(tx.registro(entity_id, "primeiro")?.fields.nome).toBe("A");
  expect(tx.registro(entity_id, "segundo")?.fields.nome).toBe("B");
  tx.apagar(entity_id, "primeiro");
  expect(tx.registros()).toMatchObject([{ type: "segundo", fields: { nome: "B" } }]);
});

it("acha, troca e apaga a linha antiga, de antes de o tipo entrar na chave", () => {
  const id = "01990000-0000-7000-8000-000000000001";
  const estado = estadoVazio();
  const antiga = { type: "tarefa", entity_id: id, version: 1, fields: { title: "Inventada" } };
  estado.copia[id] = antiga;
  const mudancas: string[] = [];
  const tx = transacaoSobre(estado, (mudanca) => {
    mudancas.push(`${mudanca.tipo} ${"id" in mudanca ? mudanca.id : ""}`);
  });

  expect(tx.registro(id, "tarefa")).toEqual(antiga);
  expect(tx.registro(id)).toEqual(antiga);
  expect(tx.registro(id, "nota")).toBeUndefined();
  tx.apagar(id, "nota");
  expect(mudancas).toEqual([]);

  tx.gravar({ ...antiga, version: 2 });
  expect(mudancas).toEqual([`apagar copia.${id}`, `gravar copia.tarefa~${id}`]);
  expect(Object.keys(estado.copia)).toEqual([`tarefa~${id}`]);

  estado.copia[id] = antiga;
  expect(() => tx.registro(id, "tarefa")).toThrow("ambíguo");
  tx.apagar(id, "tarefa");
  expect(estado.copia).toEqual({});
});

it("com a cópia rasa, o pedido que falha não deixa nada no que está salvo", async () => {
  const disco = armazemDoMac();
  const armazem = armazemPersistente("conta", disco.porta, { copiaRasa: true });
  // A ponte só aceita identificadores no formato de UUID.
  const um = "01990000-0000-7000-8000-000000000001";
  const dois = "01990000-0000-7000-8000-000000000002";
  const nota = (id: string) => ({ type: "nota", entity_id: id, version: 1, fields: {} });
  await armazem.transacao((tx) => tx.gravar(nota(um)));

  const falha = armazem.transacao((tx) => {
    tx.gravar(nota(dois));
    tx.apagar(um, "nota");
    throw new Error("no meio");
  });
  await expect(falha).rejects.toThrow("no meio");

  expect(await armazem.transacao((tx) => tx.registros())).toEqual([nota(um)]);
  expect(disco.gravacoes).toHaveLength(1);
});
