import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDaConta } from "@app/conta/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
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

function ponte(registrosIniciais: Parameters<typeof criarMotor>[0]["registrosIniciais"]) {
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

it("o conflito no primeiro acesso é descartado e a configuração segue com o da conta", async () => {
  const { motor, pedido } = ponte([]);
  let parada = true;
  const descartadas: string[] = [];
  const id = "01990000-0000-7000-8000-000000000072";
  const enviados: string[] = [];
  const dados = ligarContaAoMotor(
    {
      conta: id,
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
        const recusada = { command: "salvarOnboarding", entityId: id, estado: "conflito" };
        return { ...visao, pendencias: parada ? [recusada as never] : [] };
      },
      async resolver(entityId: string) {
        descartadas.push(entityId);
        parada = false;
      },
      retomar: async () => {},
      temLeituraConferida: async () => true,
    },
    () => true,
    () => false,
  );
  await dados.enviar(pedido("salvarOnboarding"));
  expect(descartadas).toEqual([id]);
  expect(enviados).toEqual(["salvarOnboarding"]);
});
