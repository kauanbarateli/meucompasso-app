import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { PREFERENCIA_INICIAL_DO_MENU } from "@app/conta/dominio";
import { catalogoLocalDaConta, preferenciaInicialDoMenu } from "@app/conta/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { CONTRATO, type Comando } from "@app/sync/protocolo";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { ligarContaAoMotor } from "../pacote/conta-do-motor.ts";

it("guarda a etapa offline e a relê pela cópia", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 442);
  const id = "01990000-0000-7000-8000-000000000071";
  const motor = criarMotor({
    armazem: armazemEmMemoria(id),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDaConta,
    registrosIniciais: [
      {
        type: "onboarding_conta",
        entity_id: id,
        version: 1,
        fields: {
          current_step: "boas_vindas",
          completed_steps: [],
          skipped_steps: [],
          finished: false,
          finished_at: null,
          resume_seen: false,
        },
      },
    ],
    transporte: {
      titular: id,
      async receber() {
        throw new Error("sem rede");
      },
      async enviar() {
        throw new Error("sem rede");
      },
    },
  });
  const base: PortaDeDados = {
    conta: id,
    async consultar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
    async enviar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
  };
  const dados = ligarContaAoMotor(
    base,
    { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
    () => true,
    () => true,
  );
  await expect(
    dados.enviar({
      contract: "sync/v1",
      command: "salvarOnboarding",
      entity_id: id,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes: {
        current_step: { seen: "boas_vindas", next: "perfil" },
        completed_steps: { seen: [], next: ["boas_vindas"] },
      },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("onboarding")).toMatchObject({
    current_step: "perfil",
    completed_steps: ["boas_vindas"],
    finished_at: null,
  });
  await expect(
    dados.enviar({
      contract: "sync/v1",
      command: "salvarOnboarding",
      entity_id: id,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes: { finished: { seen: false, next: true } },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("onboarding")).toMatchObject({ finished: true, finished_at: null });
  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "salvarOnboarding", estado: "pendente" },
    { command: "salvarOnboarding", estado: "pendente" },
  ]);
});

function ponte(
  registrosIniciais: NonNullable<Parameters<typeof criarMotor>[0]["registrosIniciais"]>,
) {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 443);
  const id = "01990000-0000-7000-8000-000000000072";
  const motor = criarMotor({
    armazem: armazemEmMemoria(id),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDaConta,
    registrosIniciais,
    transporte: {
      titular: id,
      async receber() {
        throw new Error("sem rede");
      },
      async enviar() {
        throw new Error("sem rede");
      },
    },
  });
  const enviados: string[] = [];
  const base: PortaDeDados = {
    conta: id,
    async consultar() {
      return null as never;
    },
    async enviar(operacao) {
      enviados.push(operacao.command);
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied",
        code: null,
        message: null,
        version: 2,
      };
    },
  };
  const dados = ligarContaAoMotor(
    base,
    { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
    () => true,
    () => false,
  );
  const pedido = (command: string) => ({
    contract: "sync/v1" as const,
    command,
    entity_id: id,
    operation_id: ids.novo(),
    observed_version: 1,
    after: null,
    created_at: mundo.relogio.agora(),
    changes: { current_step: { seen: "boas_vindas", next: "perfil" } },
  });
  return { dados, motor, enviados, pedido };
}

it("o perfil vai direto ao serviço, sem passar pela fila", async () => {
  const { dados, motor, enviados, pedido } = ponte([]);
  await expect(dados.enviar(pedido("editarPerfil"))).resolves.toMatchObject({ result: "applied" });
  expect(enviados).toEqual(["editarPerfil"]);
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("o primeiro passo de uma conta ainda fora da cópia vai direto ao serviço", async () => {
  const { dados, motor, enviados, pedido } = ponte([]);
  await dados.enviar(pedido("salvarOnboarding"));
  expect(enviados).toEqual(["salvarOnboarding"]);
  expect((await motor.visao()).pendencias).toEqual([]);
});

const CONTA = "01990000-0000-7000-8000-000000000072";

/** O motor de verdade, com um envio recusado por cima até alguém o descartar. */
function comRecusa(changes: Record<string, { seen: unknown; next: unknown }>, semRede = false) {
  const { motor, pedido } = ponte([
    {
      type: "onboarding_conta",
      entity_id: CONTA,
      version: 5,
      fields: { current_step: "contas", finished: false },
    },
  ]);
  const estado = { parada: true, descartes: 0, outroDescartou: false };
  const enviados: string[] = [];
  const dados = ligarContaAoMotor(
    {
      conta: CONTA,
      async consultar() {
        return null as never;
      },
      async enviar(operacao) {
        enviados.push(operacao.command);
        return null as never;
      },
    } as PortaDeDados,
    {
      ...motor,
      async visao() {
        const visao = await motor.visao();
        const recusada = {
          command: "salvarOnboarding",
          entityId: CONTA,
          estado: "conflito",
          changes,
        };
        return {
          ...visao,
          pendencias: estado.parada ? [recusada as never] : visao.pendencias,
        };
      },
      async resolver() {
        estado.parada = false;
        estado.descartes += 1;
        if (estado.outroDescartou) throw new Error("Isto mudou.");
      },
      retomar: async () => {},
      temLeituraConferida: async () => true,
    },
    () => true,
    () => semRede,
  );
  return { dados, motor, pedido, estado, enviados };
}

it("o conflito é descartado e vale o da conta", async () => {
  const { dados, motor, estado } = comRecusa({
    current_step: { seen: "painel", next: "cofre" },
  });
  await dados.consultar("onboarding").catch(() => {});
  expect(estado.descartes).toBe(1);
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("concluir sem internet não se perde no conflito: só a conclusão volta, na versão nova", async () => {
  const { dados, motor, estado } = comRecusa({
    current_step: { seen: "contas", next: "revisao" },
    finished: { seen: false, next: true },
  });
  await Promise.all([
    dados.consultar("onboarding").catch(() => {}),
    dados.consultar("onboarding").catch(() => {}),
  ]);
  expect(estado.descartes).toBe(1);
  const { pendencias, registros } = await motor.visao();
  expect(pendencias).toMatchObject([
    { command: "salvarOnboarding", changes: { finished: { seen: false, next: true } } },
  ]);
  expect(Object.keys(pendencias[0]?.changes ?? {})).toEqual(["finished"]);
  expect(registros[0]?.fields).toMatchObject({ current_step: "contas", finished: true });
});

it("outro já ter descartado não vira erro de quem estava gravando", async () => {
  const { dados, pedido, estado, enviados } = comRecusa(
    { finished: { seen: false, next: true } },
    true,
  );
  estado.outroDescartou = true;
  await expect(dados.enviar(pedido("salvarOnboarding"))).rejects.toBeInstanceOf(
    FalhaGuardadaNaFila,
  );
  expect(enviados).toEqual([]);
});

it("conta nova, gravação direta, fechar, abrir com a cópia e gravar: chega ao serviço na hora", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 444);
  const armazem = armazemEmMemoria(CONTA);
  const enviados: Record<string, unknown>[] = [];
  const base: PortaDeDados = {
    conta: CONTA,
    async consultar() {
      return null as never;
    },
    async enviar(operacao) {
      enviados.push(operacao.changes);
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied",
        code: null,
        message: null,
        version: 3,
      };
    },
  };
  /** A sincronização parada é o pior caso: o que for para a fila não sai. */
  const abrir = (
    registrosIniciais: NonNullable<Parameters<typeof criarMotor>[0]["registrosIniciais"]>,
  ) => {
    const motor = criarMotor({
      armazem,
      relogio: mundo.relogio,
      ids,
      catalogo: catalogoLocalDaConta,
      registrosIniciais,
      transporte: {
        titular: CONTA,
        async receber() {
          throw new Error("parada");
        },
        async enviar() {
          throw new Error("parada");
        },
      },
    });
    const dados = ligarContaAoMotor(
      base,
      { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
      () => true,
      () => false,
    );
    return { motor, dados };
  };
  const pedido = (versao: number, changes: Record<string, { seen: unknown; next: unknown }>) => ({
    contract: "sync/v1" as const,
    command: "salvarOnboarding",
    entity_id: CONTA,
    operation_id: ids.novo(),
    observed_version: versao,
    after: null,
    created_at: mundo.relogio.agora(),
    changes,
  });

  const primeira = abrir([]);
  await primeira.dados.enviar(pedido(1, { current_step: { seen: "boas_vindas", next: "perfil" } }));
  primeira.motor.encerrar();

  // A cópia ficou para trás: ainda mostra a versão de antes da gravação direta.
  const segunda = abrir([
    {
      type: "onboarding_conta",
      entity_id: CONTA,
      version: 1,
      fields: { current_step: "boas_vindas", resume_seen: false, finished: false },
    },
  ]);
  await expect(
    segunda.dados.enviar(pedido(2, { resume_seen: { seen: false, next: true } })),
  ).resolves.toMatchObject({ result: "applied" });
  expect(enviados.at(-1)).toEqual({ resume_seen: { seen: false, next: true } });
  expect((await segunda.motor.visao()).pendencias).toEqual([]);
});

/** O menu de uma conta que nunca escolheu, com um Mac que começa sem internet. */
function menuNoMac(resultado: "applied" | "conflict") {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 445);
  const rede = { fora: true };
  const enviados: Comando[] = [];
  const motor = criarMotor({
    armazem: armazemEmMemoria(CONTA),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDaConta,
    registrosIniciais: [preferenciaInicialDoMenu(CONTA)],
    transporte: {
      titular: CONTA,
      async receber(pedido) {
        if (rede.fora) throw new Error("sem rede");
        return {
          contract: CONTRATO,
          request_id: pedido.request_id,
          status: "ok",
          server_time: mundo.relogio.agora(),
          epoch: "1",
          snapshot: pedido.cursor === null,
          changes: [],
          cursor: "1",
          has_more: false,
        };
      },
      async enviar(pedido) {
        if (rede.fora) throw new Error("sem rede");
        enviados.push(...pedido.commands);
        return {
          contract: CONTRATO,
          request_id: pedido.request_id,
          server_time: mundo.relogio.agora(),
          epoch: "1",
          results: pedido.commands.map(({ operation_id, entity_id }) => ({
            operation_id,
            receipt: {
              contract: CONTRATO,
              operation_id,
              entity_id,
              result: resultado,
              code: null,
              message: null,
              version: 2,
              change_number: resultado === "applied" ? 1 : null,
              recorded_at: mundo.relogio.agora(),
              conflicts: resultado === "conflict" ? [{ field: "format", current: "veleiro" }] : [],
              last_change: null,
            },
          })),
        };
      },
    },
  });
  /** O que o serviço responde quando há internet: o menu que outro aparelho gravou. */
  const daConta = { id: CONTA, version: 2, ...PREFERENCIA_INICIAL_DO_MENU, format: "veleiro" };
  const dados = ligarContaAoMotor(
    {
      conta: CONTA,
      async consultar() {
        if (rede.fora) throw new FalhaDeDados("sem_internet", "Sem internet.");
        return daConta as never;
      },
      async enviar() {
        throw new FalhaDeDados("sem_internet", "Sem internet.");
      },
    } as PortaDeDados,
    { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
    () => true,
    () => rede.fora,
  );
  const mudar = (changes: Record<string, { seen: unknown; next: unknown }>) =>
    dados.enviar({
      contract: "sync/v1",
      command: "mudarPreferenciaDoMenu",
      entity_id: CONTA,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes,
    });
  return { dados, motor, rede, enviados, daConta, mudar };
}

it("sem internet o menu muda na hora, fica guardado e sai depois", async () => {
  const { dados, motor, rede, enviados, mudar } = menuNoMac("applied");
  expect(await dados.consultar("preferenciaDoMenu")).toEqual({
    id: CONTA,
    version: 1,
    ...PREFERENCIA_INICIAL_DO_MENU,
  });
  const atalhos = [...PREFERENCIA_INICIAL_DO_MENU.menu_shortcuts];
  await expect(
    mudar({
      format: { seen: "capsula", next: "borda" },
      menu_shortcuts: { seen: atalhos, next: ["cofre", "painel"] },
      // Lista igual e mesmo valor não são mudança: não podem disputar com outro aparelho.
      collapsed_groups: { seen: [], next: [] },
      summaries: { seen: true, next: true },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("preferenciaDoMenu")).toMatchObject({
    format: "borda",
    menu_shortcuts: ["cofre", "painel"],
  });
  const guardada = {
    format: { seen: "capsula", next: "borda" },
    menu_shortcuts: { seen: atalhos, next: ["cofre", "painel"] },
  };
  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "mudarPreferenciaDoMenu", estado: "pendente" },
  ]);
  expect((await motor.visao()).pendencias[0]?.changes).toEqual(guardada);
  expect(enviados).toEqual([]);

  rede.fora = false;
  await motor.sincronizar();
  expect(enviados).toMatchObject([
    { command: "mudarPreferenciaDoMenu", entity_id: CONTA, observed_version: 1 },
  ]);
  expect(enviados[0]?.changes).toEqual(guardada);
  expect((await motor.visao()).pendencias.filter((p) => p.estado !== "recebido")).toEqual([]);
});

it("o menu recusado vale o da conta, sem pergunta em Envio deste Mac", async () => {
  const { dados, motor, rede, daConta, mudar } = menuNoMac("conflict");
  await expect(mudar({ format: { seen: "capsula", next: "borda" } })).rejects.toBeInstanceOf(
    FalhaGuardadaNaFila,
  );
  rede.fora = false;
  await motor.sincronizar();
  expect((await motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  expect(await dados.consultar("preferenciaDoMenu")).toEqual(daConta);
  expect((await motor.visao()).pendencias).toEqual([]);
});
