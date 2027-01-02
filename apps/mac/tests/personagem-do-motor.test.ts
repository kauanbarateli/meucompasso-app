/** O personagem de Hábitos no Mac: muda sem internet, sai depois e não vira pergunta. */
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { APARENCIA_INICIAL_DO_PERSONAGEM } from "@app/habitos/dominio";
import { catalogoLocalDoPersonagem, personagemInicialDeHabitos } from "@app/habitos/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { CONTRATO, type Comando } from "@app/sync/protocolo";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { ligarContaAoMotor } from "../pacote/conta-do-motor.ts";

const CONTA = "01990000-0000-7000-8000-000000000074";

/** O personagem de uma conta que nunca escolheu, com um Mac que começa sem internet. */
function personagemNoMac(resultado: "applied" | "conflict") {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 446);
  const rede = { fora: true };
  const enviados: Comando[] = [];
  const motor = criarMotor({
    armazem: armazemEmMemoria(CONTA),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDoPersonagem,
    registrosIniciais: [personagemInicialDeHabitos(CONTA)],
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
              conflicts: resultado === "conflict" ? [{ field: "tone", current: "tom_3" }] : [],
              last_change: null,
            },
          })),
        };
      },
    },
  });
  /** O que o serviço responde quando há internet: o visual que outro aparelho gravou. */
  const daConta = { id: CONTA, version: 2, ...APARENCIA_INICIAL_DO_PERSONAGEM, tone: "tom_3" };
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
      command: "mudarPersonagemDeHabitos",
      entity_id: CONTA,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes,
    });
  return { dados, motor, rede, enviados, daConta, mudar };
}

it("sem internet o visual muda na hora, fica guardado e sai depois", async () => {
  const { dados, motor, rede, enviados, mudar } = personagemNoMac("applied");
  expect(await dados.consultar("personagemDeHabitos")).toEqual({
    id: CONTA,
    version: 1,
    ...APARENCIA_INICIAL_DO_PERSONAGEM,
  });
  await expect(
    mudar({
      haircut: { seen: "ondas", next: "cachos" },
      visible: { seen: true, next: false },
      // O mesmo valor não é mudança: não pode disputar com outro aparelho.
      tone: { seen: "tom_1", next: "tom_1" },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("personagemDeHabitos")).toMatchObject({
    haircut: "cachos",
    visible: false,
    tone: "tom_1",
  });
  const guardada = {
    haircut: { seen: "ondas", next: "cachos" },
    visible: { seen: true, next: false },
  };
  expect((await motor.visao()).pendencias[0]?.changes).toEqual(guardada);
  expect(enviados).toEqual([]);

  rede.fora = false;
  await motor.sincronizar();
  expect(enviados).toMatchObject([
    { command: "mudarPersonagemDeHabitos", entity_id: CONTA, observed_version: 1 },
  ]);
  expect(enviados[0]?.changes).toEqual(guardada);
  expect((await motor.visao()).pendencias.filter((p) => p.estado !== "recebido")).toEqual([]);
});

it("o visual recusado vale o da conta, sem pergunta em Envio deste Mac", async () => {
  const { dados, motor, rede, daConta, mudar } = personagemNoMac("conflict");
  await expect(mudar({ tone: { seen: "tom_1", next: "tom_2" } })).rejects.toBeInstanceOf(
    FalhaGuardadaNaFila,
  );
  rede.fora = false;
  await motor.sincronizar();
  expect((await motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  expect(await dados.consultar("personagemDeHabitos")).toEqual(daConta);
  expect((await motor.visao()).pendencias).toEqual([]);
});
