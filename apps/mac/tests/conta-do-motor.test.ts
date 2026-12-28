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
