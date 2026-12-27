import { expect, test } from "vitest";
import { cenario, editar, enviarAMinha, motorCom, tarefaNova } from "./apoio.ts";

test("a criação refeita já guarda o último valor se a fila parar depois dela", async () => {
  const mundo = cenario();
  const motor = motorCom(mundo, (direto) => ({
    enviar: async (pedido) => {
      if (pedido.commands.some((comando) => comando.command === "editarTarefa")) {
        await direto.enviar({ ...pedido, commands: pedido.commands.slice(0, 1) });
        throw new Error("rede caiu depois da criação");
      }
      return direto.enviar(pedido);
    },
  }));
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: { ...tarefaNova("x".repeat(201)), description: "primeira" },
  });
  await motor.sincronizar();
  await editar(motor, entityId, { description: "última" });
  await enviarAMinha(motor, entityId, { title: "Corrigida" });
  await motor.sincronizar();
  expect(mundo.servidor.registros("conta-a")).toMatchObject([
    { entity_id: entityId, fields: { title: "Corrigida", description: "última" } },
  ]);
});

test("a criação recusada usa o título já corrigido por edição", async () => {
  const mundo = cenario();
  const motor = motorCom(mundo);
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: tarefaNova("x".repeat(201)),
  });
  await motor.sincronizar();
  await editar(motor, entityId, { title: "Corrigida" });
  await enviarAMinha(motor, entityId);
  await motor.sincronizar();
  expect(mundo.servidor.registros("conta-a")).toMatchObject([
    { entity_id: entityId, fields: { title: "Corrigida" } },
  ]);
  expect((await motor.visao()).pendencias).toEqual([]);
});
