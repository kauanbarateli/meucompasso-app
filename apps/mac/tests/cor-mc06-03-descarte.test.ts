/**
 * Sonda do MC06-03 sobre 0134f6cf: descartar a captura e a nota presas em "Envio deste Mac".
 * Destino: apps/mac/tests/sonda-mc06-03-descarte.test.ts
 * Comando: pnpm vitest run --project unidade apps/mac/tests/sonda-mc06-03-descarte.test.ts
 * Pela leitura falha em 0134f6cf (envio.ts:272 só procura "tarefa") e passa em a2b8cc0f.
 * Escrita sem ter sido rodada.
 */
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { catalogoLocalDeCaptura } from "@app/captura/local";
import { catalogoLocalDeNotas } from "@app/notas/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Campos, Comando } from "@app/sync/protocolo";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { expect, it } from "vitest";
import { criarEnvioNaTela } from "../pacote/envio.ts";

const id = "01990000-0000-7000-8000-000000000001";
const casos: [string, Campos, "captura" | "nota" | "caderno"][] = [
  ["criarCaptura", { text: "Sintética" }, "captura"],
  ["criarNota", { title: "Sintética", content: "{}", notebook_id: null }, "nota"],
  ["criarCaderno", { name: "Sintético" }, "caderno"],
];

it.each(casos)("descarta o que ficou preso em %s", async (command, campos, tipo) => {
  const semRede = async () => {
    throw new Error("sem rede");
  };
  const motor = criarMotor({
    catalogo: { ...catalogoLocalDeTarefas, ...catalogoLocalDeCaptura, ...catalogoLocalDeNotas },
    armazem: armazemEmMemoria("conta-a"),
    ids: { novo: () => "01990000-0000-7000-8000-000000000009" } as never,
    relogio: relogioControlado(instante("2026-03-16T14:00:00.000Z")),
    transporte: { titular: "conta-a", enviar: semRede, receber: semRede },
  });
  await motor.adotar("conta-a", {
    contract: "sync/v1",
    operation_id: "01990000-0000-7000-8000-000000000002",
    entity_id: id,
    command,
    created_at: "2026-03-16T14:00:00.000Z",
    observed_version: null,
    after: null,
    changes: Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }])),
  } as Comando);
  const envio = criarEnvioNaTela(
    {
      visao: motor.visao,
      registrar: motor.registrar,
      resolver: motor.resolver,
      retomar: async () => {},
      emCurso: () => false,
      proximaTentativa: () => null,
      ultimaLeitura: async () => null,
    },
    () => false,
  );
  // O botão "Descartar" do cartão da captura e da nota chama isto (indicador-do-envio.tsx:213).
  await envio.descartarRascunho(id, tipo);
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("descartar uma captura conserva a nota com o mesmo identificador", async () => {
  const semRede = async () => {
    throw new Error("sem rede");
  };
  const motor = criarMotor({
    catalogo: { ...catalogoLocalDeTarefas, ...catalogoLocalDeCaptura, ...catalogoLocalDeNotas },
    armazem: armazemEmMemoria("conta-a"),
    ids: { novo: () => "01990000-0000-7000-8000-000000000009" } as never,
    relogio: relogioControlado(instante("2026-03-16T14:00:00.000Z")),
    transporte: { titular: "conta-a", enviar: semRede, receber: semRede },
  });
  for (const [command, campos, operation_id] of [
    ["criarCaptura", { text: "Captura" }, "01990000-0000-7000-8000-000000000002"],
    [
      "criarNota",
      { title: "Nota", content: "{}", notebook_id: null },
      "01990000-0000-7000-8000-000000000003",
    ],
  ] as const) {
    await motor.adotar("conta-a", {
      contract: "sync/v1",
      operation_id,
      entity_id: id,
      command,
      created_at: "2026-03-16T14:00:00.000Z",
      observed_version: null,
      after: null,
      changes: Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }])),
    });
  }
  const envio = criarEnvioNaTela(
    {
      visao: motor.visao,
      registrar: motor.registrar,
      resolver: motor.resolver,
      retomar: async () => {},
      emCurso: () => false,
      proximaTentativa: () => null,
      ultimaLeitura: async () => null,
    },
    () => false,
  );
  await envio.descartarRascunho(id, "captura");
  expect((await motor.visao()).pendencias.map((p) => p.command)).toEqual(["criarNota"]);
});
