/**
 * A recusa por aceite pendente não custa nada à fila de quem escreveu sem rede: o motor do
 * cliente guarda o comando e o envia, igual, depois do aceite.
 */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { afterEach, expect, it, vi } from "vitest";
// O aceite é simulado na fronteira de envio usada pelo ciclo do Mac.
import { criarCicloDeSincronizacao } from "../../../packages/sync/ciclo.ts";
import { armazemEmMemoria, transporteEmMemoria } from "../../../packages/sync/memoria.ts";
import { criarMotor, type Transporte } from "../../../packages/sync/motor.ts";
import { criarServidorEmMemoria } from "../../../packages/sync/servidor.ts";

const CATALOGO = {
  criarTarefa: { type: "tarefa", acao: "criar", campos: ["title"] },
} as const;

afterEach(() => vi.useRealTimers());

it("aceite pendente para o envio sem tirar nada da fila", async () => {
  vi.useFakeTimers();
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  let semente = 0;
  const ids = criarGeradorDeIds({
    relogio,
    preencherComAleatorios: (bytes) => bytes.fill(++semente),
  });
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: CATALOGO,
    ler: (_comando, campos) => campos,
  });
  const titular = ids.novo();
  const porBaixo = transporteEmMemoria(servidor, servidor.abrirSessao(titular), titular);
  let pendente = true;
  const enviados: string[] = [];
  const transporte: Transporte = {
    ...porBaixo,
    enviar: async (pedido) => {
      enviados.push(...pedido.commands.map((comando) => comando.operation_id));
      return pendente
        ? {
            contract: pedido.contract,
            request_id: pedido.request_id,
            error: { code: "aceite_pendente", message: "Há um texto novo para aceitar." },
          }
        : porBaixo.enviar(pedido);
    },
  };
  const motor = criarMotor({
    armazem: armazemEmMemoria(titular),
    transporte,
    relogio,
    ids,
    catalogo: CATALOGO,
  });
  const aoTerminar = vi.fn();
  const ciclo = criarCicloDeSincronizacao(motor, aoTerminar);
  try {
    const { operationId } = await ciclo.registrar({
      command: "criarTarefa",
      changes: { title: "Escrita sem rede" },
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(aoTerminar).toHaveBeenLastCalledWith({ situacao: "pausado", codigo: "aceite_pendente" });
    expect(enviados).toEqual([operationId]);
    expect(servidor.efeitos(titular)).toEqual([]);
    const antes = await motor.visao();
    expect(antes.registros).toMatchObject([
      { fields: { title: "Escrita sem rede" }, situacao: "envio_parado" },
    ]);
    expect(antes.pendencias).toMatchObject([{ operationId, estado: "pendente", recibo: null }]);

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(enviados).toEqual([operationId]);
    expect(await motor.visao()).toEqual(antes);

    pendente = false;
    await ciclo.retomar();

    expect(enviados).toEqual([operationId, operationId]);
    expect(servidor.efeitos(titular)).toEqual([operationId]);
    const depois = await motor.visao();
    expect(depois.registros).toMatchObject([
      { fields: { title: "Escrita sem rede" }, situacao: "em_dia" },
    ]);
    expect(depois.pendencias).toEqual([]);
  } finally {
    ciclo.encerrar();
  }
});
