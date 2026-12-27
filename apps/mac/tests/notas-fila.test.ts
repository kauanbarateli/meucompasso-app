/**
 * Escrever sem rede no Mac: o motor, o armazém e a porta das notas são os de verdade; o serviço
 * é um simulador que aplica na ordem em que recebe.
 */
import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { respostaCadernos, respostaNota, respostaNotas } from "@app/notas/contrato";
import { documentoDoTexto } from "@app/notas/dominio";
import { catalogoLocalDeNotas } from "@app/notas/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it, vi } from "vitest";
import { ligarNotasAoMotor } from "../pacote/notas-do-motor.ts";

const TITULAR = "conta-sintetica";
const AGORA = "2026-03-16T12:00:00.000Z";
let contador = 0;
const novoId = () => `00000000-0000-4000-8000-${String(++contador).padStart(12, "0")}`;

// biome-ignore lint/suspicious/noExplicitAny: envelopes sintéticos do simulador.
type Qualquer = any;

function mac() {
  const rede = { fora: false };
  const recebidos: Qualquer[] = [];
  const tratar = (op: Qualquer) => {
    recebidos.push(op);
    return {
      contract: "sync/v1",
      operation_id: op.operation_id,
      entity_id: op.entity_id,
      result: "applied",
      code: null,
      message: null,
      version: (op.observed_version ?? 0) + 1,
      change_number: null,
      recorded_at: AGORA,
      conflicts: [],
      last_change: null,
    } as Qualquer;
  };
  const cair = () => {
    if (rede.fora) throw new FalhaDeDados("sem_internet", "Sem internet.");
  };
  const motor = criarMotor({
    catalogo: catalogoLocalDeNotas,
    armazem: armazemEmMemoria(TITULAR),
    ids: { novo: novoId } as Qualquer,
    relogio: { agora: () => AGORA } as Qualquer,
    transporte: {
      titular: TITULAR,
      async receber(pedido: Qualquer) {
        cair();
        return {
          contract: pedido.contract,
          request_id: pedido.request_id,
          status: "ok",
          server_time: AGORA,
          epoch: "epoca-1",
          snapshot: false,
          changes: [],
          cursor: "c1",
          has_more: false,
        } as Qualquer;
      },
      async enviar(pedido: Qualquer) {
        cair();
        return {
          contract: pedido.contract,
          request_id: pedido.request_id,
          epoch: pedido.epoch,
          server_time: AGORA,
          results: pedido.commands.map((c: Qualquer) => ({
            operation_id: c.operation_id,
            receipt: tratar(c),
          })),
        } as Qualquer;
      },
    },
  });
  const porta = ligarNotasAoMotor(
    {
      conta: TITULAR,
      async consultar() {
        cair();
        return { items: [], mais: false };
      },
      async enviar(operacao: Qualquer) {
        cair();
        return tratar(operacao);
      },
    } as Qualquer,
    // O ciclo de sincronização é chamado pelo teste.
    { ...motor, retomar: () => {}, temLeituraConferida: async () => true },
    () => true,
    () => rede.fora,
  );
  return { porta, motor, rede, recebidos };
}

const operacao = (command: string, entity_id: string, changes: Record<string, unknown>) =>
  ({
    contract: "sync/v1",
    command,
    operation_id: novoId(),
    entity_id,
    observed_version: null,
    after: null,
    changes: Object.fromEntries(Object.entries(changes).map(([campo, next]) => [campo, { next }])),
    created_at: AGORA,
  }) as Qualquer;

it("sem rede, o caderno e a nota ficam guardados, legíveis, e saem na ordem", async () => {
  const { porta, motor, rede, recebidos } = mac();
  const caderno = novoId();
  const nota = novoId();
  rede.fora = true;

  await expect(
    porta.enviar(operacao("criarCaderno", caderno, { name: "Viagem" })),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  await expect(
    porta.enviar(
      operacao("criarNota", nota, {
        title: "Roteiro",
        content: documentoDoTexto("Escrito no avião"),
        notebook_id: caderno,
      }),
    ),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);

  expect(respostaCadernos.parse(await porta.consultar("cadernos"))).toMatchObject({
    items: [{ id: caderno, name: "Viagem", total: 1 }],
  });
  expect(respostaNotas.parse(await porta.consultar("notas")).items).toMatchObject([
    { id: nota, title: "Roteiro", notebook_name: "Viagem" },
  ]);
  expect(respostaNota.parse(await porta.consultar("nota", { id: nota }))).toMatchObject({
    content: documentoDoTexto("Escrito no avião"),
  });

  rede.fora = false;
  await motor.sincronizar();
  await vi.waitFor(() =>
    expect(recebidos.map(({ command }) => command)).toEqual(["criarCaderno", "criarNota"]),
  );
});
