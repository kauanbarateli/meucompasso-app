import { expect, test } from "vitest";
import { cenario, criarTarefa, editar, excluir } from "./apoio.ts";

test("dez edições sem rede saem na ordem e chegam ao último texto", async () => {
  const { servidor, aparelho } = cenario();
  const mac = aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Original");
  await mac.motor.sincronizar();
  mac.rede.fora = true;
  for (let numero = 1; numero <= 10; numero++) {
    await editar(mac, tarefa, { title: `Edição ${numero}` });
  }
  const pendencias = (await mac.motor.visao()).pendencias;
  expect(pendencias).toHaveLength(10);
  expect((await mac.motor.visao()).registros).toMatchObject([{ fields: { title: "Edição 10" } }]);
  mac.rede.fora = false;
  await mac.motor.sincronizar();
  expect((await mac.motor.visao()).pendencias).toEqual([]);
  expect(servidor.registros("conta-a")).toMatchObject([
    { entity_id: tarefa, version: 11, fields: { title: "Edição 10" } },
  ]);
  expect(servidor.efeitos("conta-a").slice(1)).toEqual(pendencias.map((p) => p.operationId));
  expect(servidor.registros("conta-b")).toEqual([]);
});

test("desfazer exclusão ainda não enviada restaura a tarefa sem rede", async () => {
  const { servidor, aparelho } = cenario();
  const mac = aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Para guardar");
  await mac.motor.sincronizar();
  mac.rede.fora = true;
  const { operationId } = await excluir(mac, tarefa);
  if (!operationId) throw new Error("A exclusão não entrou na fila.");
  expect((await mac.motor.visao()).registros).toEqual([]);
  await mac.motor.desfazer(operationId);
  expect((await mac.motor.visao()).registros).toMatchObject([
    { entity_id: tarefa, fields: { title: "Para guardar" } },
  ]);
  expect((await mac.motor.visao()).pendencias).toEqual([]);
  mac.rede.fora = false;
  await mac.motor.sincronizar();
  expect(servidor.registros("conta-a")).toHaveLength(1);
  expect(servidor.efeitos("conta-a")).not.toContain(operationId);
});

test("desfazer não descarta a exclusão que pode ter chegado ao serviço", async () => {
  const { servidor, aparelho } = cenario();
  const mac = aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Para guardar");
  await mac.motor.sincronizar();
  const { operationId } = await excluir(mac, tarefa);
  if (!operationId) throw new Error("A exclusão não entrou na fila.");
  mac.rede.perderEnvios = 1;
  await mac.motor.sincronizar();
  await expect(mac.motor.desfazer(operationId)).rejects.toThrow();
  expect((await mac.motor.visao()).pendencias).toMatchObject([{ operationId }]);
  expect(servidor.efeitos("conta-a")).toContain(operationId);
});
