import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { expect, it } from "vitest";
import { geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";

it("une o dia escolhido no Mac à hora alterada no outro aparelho", async () => {
  const relogio = relogioControlado(instante("2026-03-16T14:00:00.000Z"));
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: catalogoLocalDeTarefas,
    ler: (command, campos) =>
      command === "criarTarefa" ? { ...campos, due_time: null, status: "open" } : campos,
  });
  const enviados: Comando[] = [];
  function aparelho(semente: number) {
    const direto = transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a");
    return criarMotor({
      catalogo: catalogoLocalDeTarefas,
      armazem: armazemEmMemoria("conta-a"),
      ids: geradorRepetivel(relogio, semente),
      relogio,
      transporte: {
        ...direto,
        async enviar(pedido) {
          enviados.push(...structuredClone(pedido.commands));
          return direto.enviar(pedido);
        },
      },
    });
  }
  const mac = aparelho(701),
    web = aparelho(702);
  await mac.sincronizar();
  const { entityId } = await mac.registrar({
    command: "criarTarefa",
    changes: { title: "Sintética", description: "", due_on: "2026-03-20" },
  });
  await mac.sincronizar();
  await web.sincronizar();
  const vistaMac = (await mac.visao()).registros.find((r) => r.entity_id === entityId);
  const vistaWeb = (await web.visao()).registros.find((r) => r.entity_id === entityId);
  if (!vistaMac || !vistaWeb) throw new Error("Falta a tarefa na cópia.");
  await mac.registrar({
    command: "editarTarefa",
    entityId,
    visto: vistaMac,
    changes: { due_on: "2026-03-21" },
  });
  await web.registrar({
    command: "editarTarefa",
    entityId,
    visto: vistaWeb,
    changes: { due_time: "10:00" },
  });
  await web.sincronizar();
  enviados.length = 0;
  await mac.sincronizar();
  expect(enviados.map((p) => Object.keys(p.changes))).toEqual([["due_on"]]);
  expect((await mac.visao()).pendencias).toEqual([]);
  expect(servidor.registros("conta-a")).toMatchObject([
    { entity_id: entityId, fields: { due_on: "2026-03-21", due_time: "10:00" } },
  ]);
  const atual = (await mac.visao()).registros.find((r) => r.entity_id === entityId);
  if (!atual) throw new Error("Falta a tarefa atualizada.");
  await mac.registrar({
    command: "editarTarefa",
    entityId,
    visto: atual,
    changes: { due_on: null },
  });
  expect((await mac.visao()).pendencias).toMatchObject([
    { changes: { due_on: { next: null }, due_time: { seen: "10:00", next: null } } },
  ]);
});
