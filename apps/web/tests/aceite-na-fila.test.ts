/**
 * A recusa por aceite pendente não custa nada à fila de quem escreveu sem rede: o motor do
 * cliente guarda o comando e o envia, igual, depois do aceite.
 */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { expect, it } from "vitest";
// Só o teste junta o motor ao aplicativo, que ainda não sincroniza.
import { armazemEmMemoria, transporteEmMemoria } from "../../../packages/sync/memoria.ts";
import { criarMotor, type Transporte } from "../../../packages/sync/motor.ts";
import { criarServidorEmMemoria } from "../../../packages/sync/servidor.ts";

const CATALOGO = {
  criarTarefa: { type: "tarefa", acao: "criar", campos: ["title"] },
} as const;

it("aceite pendente para o envio sem tirar nada da fila", async () => {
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
  const { operationId } = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Escrita sem rede" },
  });

  const parado = await motor.sincronizar();

  // "adiado", e não "pausado": o motor ainda não conhece o código e tenta de novo depois.
  expect(parado).toEqual({ situacao: "adiado", codigo: "aceite_pendente" });
  const [registro] = (await motor.visao()).registros;
  expect(registro).toMatchObject({ situacao: "envio_parado" });

  pendente = false;
  await motor.sincronizar();

  expect(enviados).toEqual([operationId, operationId]);
  const [aplicado] = (await motor.visao()).registros;
  expect(aplicado).toMatchObject({ situacao: "em_dia" });
});
