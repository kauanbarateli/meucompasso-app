import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { ordenarColunaDoQuadro } from "@app/tarefas/dominio";
import { catalogoLocalDeTarefas, leituraDasTarefasDoMotor } from "@app/tarefas/local";
import { expect, test } from "vitest";
import { geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";

test("as ações de situação entram em sequência na fila de tarefas", async () => {
  const relogio = relogioControlado(instante("2026-03-01T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 10603);
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: catalogoLocalDeTarefas,
    ler: (comando, campos) => (comando === "criarTarefa" ? { ...campos, status: "open" } : campos),
  });
  const token = servidor.abrirSessao("conta-a");
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: transporteEmMemoria(servidor, token, "conta-a"),
  });
  await motor.sincronizar();
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Sintética", description: "", due_on: null },
  });
  await motor.sincronizar();
  for (const [command, status] of [
    ["iniciarTarefa", "in_progress"],
    ["pausarTarefa", "paused"],
    ["cancelarTarefa", "cancelled"],
    ["reabrirTarefa", "open"],
  ] as const) {
    const vista = (await motor.visao()).registros.find((r) => r.entity_id === entityId);
    if (!vista) throw new Error("Tarefa ausente da cópia.");
    await motor.registrar({ command, entityId, visto: vista, changes: { status } });
  }
  const fila = (await motor.visao()).pendencias;
  expect(fila.map((p) => p.command)).toEqual([
    "iniciarTarefa",
    "pausarTarefa",
    "cancelarTarefa",
    "reabrirTarefa",
  ]);
  await motor.sincronizar();
  expect((await motor.visao()).pendencias).toEqual([]);
  expect(servidor.registros("conta-a")).toMatchObject([
    { entity_id: entityId, fields: { status: "open" } },
  ]);
  expect(servidor.efeitos("conta-a").slice(1)).toEqual(fila.map((p) => p.operationId));
});

test("a exclusão local pode ser desfeita antes de sair", async () => {
  const relogio = relogioControlado(instante("2026-03-01T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 10604);
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: catalogoLocalDeTarefas,
    ler: (_comando, campos) => campos,
  });
  const token = servidor.abrirSessao("conta-a");
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: transporteEmMemoria(servidor, token, "conta-a"),
  });
  await motor.sincronizar();
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Sintética", description: "", due_on: null },
  });
  await motor.sincronizar();
  const vista = (await motor.visao()).registros.find((r) => r.entity_id === entityId);
  if (!vista) throw new Error("Tarefa ausente da cópia.");
  const { operationId } = await motor.registrar({
    command: "excluirTarefa",
    entityId,
    visto: vista,
  });
  if (!operationId) throw new Error("Exclusão não enfileirada.");
  expect((await motor.visao()).registros).toHaveLength(0);
  await motor.desfazer(operationId);
  expect((await motor.visao()).registros).toMatchObject([
    { entity_id: entityId, fields: { title: "Sintética" } },
  ]);
  expect((await motor.visao()).pendencias).toEqual([]);
});

test("movimentos locais conservam a ordem e a situação na mesma coluna", async () => {
  const relogio = relogioControlado(instante("2026-03-01T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 10605);
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: catalogoLocalDeTarefas,
    ler: (command, campos) => (command === "criarTarefa" ? { ...campos, status: "open" } : campos),
  });
  const token = servidor.abrirSessao("conta-a");
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: transporteEmMemoria(servidor, token, "conta-a"),
  });
  await motor.sincronizar();
  const primeira = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Primeira", description: "", due_on: null },
  });
  const segunda = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Segunda", description: "", due_on: null },
  });
  await motor.sincronizar();
  const vista = (await motor.visao()).registros.find((r) => r.entity_id === segunda.entityId);
  if (!vista) throw new Error("Tarefa ausente.");
  await motor.registrar({
    command: "moverTarefa",
    entityId: segunda.entityId,
    visto: { ...vista, fields: { ...vista.fields, board_move: null } },
    changes: {
      board_move: { source_column: "open", column: "open", before_id: primeira.entityId },
    },
  });
  const visao = await motor.visao();
  const leitura = await leituraDasTarefasDoMotor(visao).listar();
  expect(ordenarColunaDoQuadro(leitura, "open").map((t) => t.id)).toEqual([
    segunda.entityId,
    primeira.entityId,
  ]);
  expect(leitura.every((t) => t.status === "open")).toBe(true);
  expect(visao.pendencias).toMatchObject([
    {
      command: "moverTarefa",
      changes: {
        board_move: {
          next: { source_column: "open", column: "open", before_id: primeira.entityId },
        },
      },
    },
  ]);
});

test("a fila aceita âncora externa para tarefa pessoal, mas não recebe comando da origem", async () => {
  const relogio = relogioControlado(instante("2026-03-01T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 10606);
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: catalogoLocalDeTarefas,
    ler: (command, campos) => (command === "criarTarefa" ? { ...campos, status: "open" } : campos),
  });
  const token = servidor.abrirSessao("conta-a");
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: transporteEmMemoria(servidor, token, "conta-a"),
  });
  await motor.sincronizar();
  const pessoal = await motor.registrar({
    command: "criarTarefa",
    changes: { title: "Pessoal", description: "", due_on: null },
  });
  await motor.sincronizar();
  const vista = (await motor.visao()).registros.find(
    (registro) => registro.entity_id === pessoal.entityId,
  );
  if (!vista) throw new Error("A tarefa pessoal não está na cópia.");
  const externa = "01990000-0000-7000-8000-000000000099";
  await motor.registrar({
    command: "moverTarefa",
    entityId: pessoal.entityId,
    visto: { ...vista, fields: { ...vista.fields, board_move: null } },
    changes: { board_move: { source_column: "open", column: "open", before_id: externa } },
  });
  await expect(
    motor.registrar({
      command: "moverTarefaClickUp",
      entityId: externa,
      visto: vista,
      changes: {
        board_move: { source_column: "open", column: "open", before_id: pessoal.entityId },
      },
    }),
  ).rejects.toThrow("Comando desconhecido");
  const fila = (await motor.visao()).pendencias;
  expect(fila).toHaveLength(1);
  expect(fila[0]).toMatchObject({
    entityId: pessoal.entityId,
    command: "moverTarefa",
    changes: {
      board_move: { next: { before_id: externa } },
    },
  });
});
