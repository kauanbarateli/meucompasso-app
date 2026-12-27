import { instante } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import type { Comando, PedidoDeEnvio, Recibo } from "@app/sync/protocolo";
import { expect, it, vi } from "vitest";
import { enviarLoteDoMac } from "../pacote/sincronizacao.ts";

it("conserva o recibo anterior e recusa o restante quando o acesso é revogado", async () => {
  const agora = instante("2026-03-16T12:00:00.000Z");
  const comandos: Comando[] = [1, 2, 3].map((numero) => ({
    contract: "sync/v1",
    operation_id: `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`,
    entity_id: `00000000-0000-4000-9000-${String(numero).padStart(12, "0")}`,
    command: "criarTarefa",
    created_at: agora,
    observed_version: null,
    after: null,
    changes: {},
  }));
  const pedido = {
    contract: "sync/v1",
    request_id: "00000000-0000-4000-8000-000000000010",
    epoch: "epoca",
    commands: comandos,
  } satisfies PedidoDeEnvio;
  const primeiro = comandos[0];
  if (!primeiro) throw new Error("Comando ausente.");
  const recibo = {
    operation_id: primeiro.operation_id,
    entity_id: primeiro.entity_id,
    contract: "sync/v1",
    result: "applied",
    code: null,
    message: null,
    version: 1,
    change_number: 1,
    recorded_at: agora,
    conflicts: [],
    last_change: null,
  } satisfies Recibo;
  const enviar = vi
    .fn()
    .mockResolvedValueOnce(recibo)
    .mockRejectedValueOnce(new FalhaDeDados("sem_sessao", "Entre de novo."));
  const anotados: string[] = [];
  const resposta = await enviarLoteDoMac(
    pedido,
    enviar,
    () => {},
    () => agora,
    (comando) => anotados.push(comando.operation_id),
  );
  expect(enviar).toHaveBeenCalledTimes(2);
  expect(anotados).toEqual([primeiro.operation_id]);
  expect(resposta).toMatchObject({
    results: [
      { operation_id: comandos[0]?.operation_id, receipt: recibo },
      { operation_id: comandos[1]?.operation_id, error: { code: "sem_sessao" } },
      { operation_id: comandos[2]?.operation_id, error: { code: "sem_sessao" } },
    ],
  });
});
