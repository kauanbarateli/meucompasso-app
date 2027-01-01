import type { Motor } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";
import { expect, test } from "vitest";
import { cenario, DIA, editar, enviarAMinha, geradorRepetivel, motorCom } from "./apoio.ts";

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

test("retomadas preservam o envelope; só a escolha como nova troca os identificadores", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 433);
  const enviados: Comando[] = [];
  const motor = motorCom(mundo, (direto) => ({
    async enviar(pedido) {
      enviados.push(...structuredClone(pedido.commands));
      return direto.enviar(pedido);
    },
  }));
  const comando: Comando = {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: ids.novo(),
    command: "criarTarefa",
    created_at: mundo.relogio.agora(),
    observed_version: null,
    after: null,
    changes: {
      title: { next: "x".repeat(201) },
      description: { next: "" },
      due_on: { next: null },
    },
  };
  await motor.adotar("conta-a", comando);
  await motor.adotar("conta-a", comando);
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    await motor.sincronizar();
    expect((await motor.visao()).pendencias).toMatchObject([
      {
        operationId: comando.operation_id,
        entityId: comando.entity_id,
        estado: "conferir",
        changes: comando.changes,
      },
    ]);
    expect(enviados).toEqual([]);
  }

  let [presa] = (await motor.visao()).pendencias;
  if (!presa) throw new Error("A operação em dúvida sumiu.");
  await motor.resolver(comando.entity_id, { tipo: "enviar", visto: presa.atual });
  await motor.sincronizar();
  expect(enviados).toEqual([comando]);
  [presa] = (await motor.visao()).pendencias;
  expect(presa).toMatchObject({ estado: "corrigir", recibo: { code: "invalido" } });
  if (!presa) throw new Error("A recusa não ficou na fila.");

  await motor.resolver(comando.entity_id, {
    tipo: "enviar_como_nova",
    visto: presa.atual,
    correcoes: { title: "Corrigida" },
  });
  const [nova] = (await motor.visao()).pendencias;
  expect(nova?.operationId).not.toBe(comando.operation_id);
  expect(nova?.entityId).not.toBe(comando.entity_id);
  await motor.sincronizar();
  expect(mundo.servidor.registros("conta-a")).toMatchObject([{ fields: { title: "Corrigida" } }]);
});

/** A criação chegou, o Mac adota o envelope sem nunca ter lido, e só volta sem o recibo. */
async function criacaoQueJaChegou(
  antesDeVoltar: (mundo: ReturnType<typeof cenario>, mac: Motor, id: string) => Promise<unknown>,
) {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 434);
  const comando: Comando = {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: ids.novo(),
    command: "criarTarefa",
    created_at: mundo.relogio.agora(),
    observed_version: null,
    after: null,
    changes: { title: { next: "Já salva" }, description: { next: "" }, due_on: { next: null } },
  };
  mundo.servidor.enviar(mundo.servidor.abrirSessao("conta-a"), {
    contract: "sync/v1",
    request_id: ids.novo(),
    epoch: "1",
    commands: [comando],
  });
  const motor = motorCom(mundo);
  await motor.adotar("conta-a", comando);
  await antesDeVoltar(mundo, motor, comando.entity_id);
  mundo.relogio.avancar(91 * DIA);
  mundo.servidor.limpar();
  await motor.sincronizar();
  const [presa] = (await motor.visao()).pendencias;
  if (!presa) throw new Error("A operação em dúvida sumiu.");
  await motor.resolver(comando.entity_id, { tipo: "enviar", visto: presa.atual });
  await motor.sincronizar();
  return { mundo, motor, id: comando.entity_id };
}

test("criação que já chegou, reenviada sem o recibo guardado, não pede correção", async () => {
  const { mundo, motor } = await criacaoQueJaChegou(async () => {});

  expect((await motor.visao()).pendencias).toEqual([]);
  expect(mundo.servidor.registros("conta-a")).toMatchObject([{ fields: { title: "Já salva" } }]);
});

test("com uma edição atrás, a criação que já chegou fica na fila e a edição tem saída", async () => {
  const { mundo, motor, id } = await criacaoQueJaChegou((_, mac, tarefa) =>
    editar(mac, tarefa, { title: "Corrigida no Mac" }),
  );

  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "criarTarefa", estado: "corrigir" },
    { command: "editarTarefa", estado: "conflito" },
  ]);
  await enviarAMinha(motor, id);
  await motor.sincronizar();
  expect((await motor.visao()).pendencias).toEqual([]);
  expect(mundo.servidor.registros("conta-a")).toMatchObject([
    { fields: { title: "Corrigida no Mac" } },
  ]);
});

test("se alguém mudou depois, o aviso da criação continua", async () => {
  const { mundo, motor } = await criacaoQueJaChegou(async (mundo, _, tarefa) => {
    const web = motorCom(mundo);
    await web.sincronizar();
    await editar(web, tarefa, { title: "Mudada na web" });
    await web.sincronizar();
  });

  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "criarTarefa", estado: "corrigir" },
  ]);
  expect(mundo.servidor.registros("conta-a")).toMatchObject([
    { fields: { title: "Mudada na web" } },
  ]);
});
