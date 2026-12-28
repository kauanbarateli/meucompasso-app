import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Catalogo, Comando } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { expect, test } from "vitest";
import { DIA, geradorRepetivel } from "./apoio.ts";

test("reenvio antigo preserva a ordem de edição, conclusão, reabertura e nova conclusão", async () => {
  const relogio = relogioControlado(instante("2026-03-01T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 713);
  const catalogo: Catalogo = {
    criarTarefa: { type: "tarefa", acao: "criar", campos: ["title", "description", "due_on"] },
    editarTarefa: { type: "tarefa", acao: "editar" },
    concluirTarefa: { type: "tarefa", acao: "editar" },
    reabrirTarefa: { type: "tarefa", acao: "editar" },
  };
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo,
    ler(command, campos) {
      if (command === "criarTarefa") return { ...campos, status: "open" };
      const autorizados = command === "editarTarefa" ? ["title"] : ["status"];
      return Object.keys(campos).every((campo) => autorizados.includes(campo)) ? campos : null;
    },
  });
  const token = servidor.abrirSessao("conta-a");
  const direto = transporteEmMemoria(servidor, token, "conta-a");
  const enviados: Comando[] = [];
  const motor = criarMotor({
    catalogo,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: {
      ...direto,
      async enviar(pedido) {
        enviados.push(...structuredClone(pedido.commands));
        return direto.enviar(pedido);
      },
    },
  });
  await motor.sincronizar();
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Original", description: "", due_on: null },
  });
  await motor.sincronizar();
  enviados.length = 0;
  await motor.adotar("conta-a", {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: entityId,
    command: "editarTarefa",
    observed_version: 1,
    after: null,
    created_at: relogio.agora(),
    changes: { title: { seen: "Original", next: "Editada" } },
  });
  for (const [command, status] of [
    ["concluirTarefa", "done"],
    ["reabrirTarefa", "open"],
    ["concluirTarefa", "done"],
  ] as const) {
    const [vista] = (await motor.visao()).registros;
    if (!vista) throw new Error("Tarefa não apareceu na cópia.");
    await motor.registrar({ command, entityId, visto: vista, changes: { status } });
  }
  relogio.avancar(91 * DIA);
  await motor.sincronizar();
  const [presa] = (await motor.visao()).pendencias;
  if (!presa) throw new Error("A edição não aguardou conferência.");
  await motor.resolver(entityId, { tipo: "enviar", visto: presa.atual });
  await motor.sincronizar();
  expect(enviados.map(({ command }) => command)).toEqual([
    "editarTarefa",
    "concluirTarefa",
    "reabrirTarefa",
    "concluirTarefa",
  ]);
  expect(enviados.slice(1).map(({ after }) => after)).toEqual(
    enviados.slice(0, -1).map(({ operation_id }) => operation_id),
  );
  expect(servidor.registros("conta-a")).toMatchObject([
    { entity_id: entityId, fields: { title: "Editada", status: "done" } },
  ]);
  expect((await motor.visao()).pendencias).toEqual([]);
});
