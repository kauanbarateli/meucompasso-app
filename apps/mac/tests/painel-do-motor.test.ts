import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { ID_DO_ESTADO_DO_PAINEL } from "@app/painel/dominio";
import { catalogoLocalDoPainel } from "@app/painel/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { ligarPainelAoMotor } from "../pacote/painel-do-motor.ts";

it("a escolha offline é gravada na fila e pode ser lida novamente", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 441);
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDoPainel,
    registrosIniciais: [
      {
        type: "perfis_painel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        version: 1,
        fields: { state: null },
      },
    ],
    transporte: {
      titular: "conta-a",
      async receber() {
        throw new Error("sem rede");
      },
      async enviar() {
        throw new Error("sem rede");
      },
    },
  });
  const base: PortaDeDados = {
    conta: "conta-a",
    async consultar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
    async enviar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
  };
  const dados = ligarPainelAoMotor(
    base,
    { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
    () => true,
    () => true,
    () => () => {},
  );
  expect(await dados.consultar("perfisDoPainel")).toEqual({ version: 1, state: null });
  const state = JSON.stringify({
    selected: "01990000-0000-7000-8000-000000000001",
    profiles: [
      { id: "01990000-0000-7000-8000-000000000001", name: "Visão geral", blocks: [], defaults: [] },
    ],
  });
  await expect(
    dados.enviar({
      contract: "sync/v1",
      command: "mudarPainel",
      entity_id: ID_DO_ESTADO_DO_PAINEL,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes: { state: { seen: null, next: state } },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("perfisDoPainel")).toEqual({ version: 1, state });
  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "mudarPainel", estado: "pendente" },
  ]);
  dados.encerrarPainel();
});
