import { expect, test } from "vitest";
import type { Comando } from "@app/sync/protocolo";
import { cenario, geradorRepetivel, motorCom } from "./apoio.ts";

test.each([true, false])(
  "reenvia o mesmo envelope em dúvida, serviço recebeu=%s",
  async (chegou) => {
    const mundo = cenario();
    const ids = geradorRepetivel(mundo.relogio, 431);
    const comando: Comando = {
      contract: "sync/v1",
      operation_id: ids.novo(),
      entity_id: ids.novo(),
      command: "criarTarefa",
      created_at: mundo.relogio.agora(),
      observed_version: null,
      after: null,
      changes: { title: { next: "Uma tarefa" }, description: { next: "" }, due_on: { next: null } },
    };
    const token = mundo.servidor.abrirSessao("conta-a");
    if (chegou)
      mundo.servidor.enviar(token, {
        contract: "sync/v1",
        request_id: ids.novo(),
        epoch: "1",
        commands: [comando],
      });
    const motor = motorCom(mundo);
    await motor.adotar("conta-a", comando);
    const [antes] = (await motor.visao()).pendencias;
    expect(antes).toMatchObject({ operationId: comando.operation_id, estado: "conferir" });
    await motor.sincronizar();
    const [pendencia] = (await motor.visao()).pendencias;
    if (!pendencia) throw new Error("A operação em dúvida sumiu.");
    await motor.resolver(comando.entity_id, { tipo: "enviar", visto: pendencia.atual });
    await motor.sincronizar();
    expect(mundo.servidor.efeitos("conta-a")).toEqual([comando.operation_id]);
    expect(mundo.servidor.registros("conta-a")).toHaveLength(1);
    expect((await motor.visao()).pendencias).toEqual([]);
  },
);

test("não adota envelope de outra conta", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 432);
  const motor = motorCom(mundo);
  const comando: Comando = {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: ids.novo(),
    command: "criarTarefa",
    created_at: mundo.relogio.agora(),
    observed_version: null,
    after: null,
    changes: { title: { next: "Outra conta" }, description: { next: "" }, due_on: { next: null } },
  };
  await expect(motor.adotar("conta-b", comando)).rejects.toThrow();
  expect((await motor.visao()).pendencias).toEqual([]);
});

test("não troca o identificador nem altera o envio em dúvida sem recusa definitiva", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 433);
  const motor = motorCom(mundo);
  const comando: Comando = {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: ids.novo(),
    command: "criarTarefa",
    created_at: mundo.relogio.agora(),
    observed_version: null,
    after: null,
    changes: { title: { next: "Original" }, description: { next: "" }, due_on: { next: null } },
  };
  await motor.adotar("conta-a", comando);
  await expect(
    motor.resolver(comando.entity_id, {
      tipo: "enviar",
      visto: null,
      correcoes: { title: "Outro" },
    }),
  ).rejects.toThrow("dúvida");
  expect((await motor.visao()).pendencias).toMatchObject([
    { operationId: comando.operation_id, estado: "conferir", changes: comando.changes },
  ]);
});
