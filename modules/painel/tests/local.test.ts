import type { Visao } from "@app/sync/motor";
import { expect, it } from "vitest";
import { ID_DO_ESTADO_DO_PAINEL } from "../dominio.ts";
import { perfisNaCopia } from "../local.ts";

it("mostra o estado virtual e destaca a versão do outro aparelho num conflito", () => {
  expect(perfisNaCopia({ registros: [], pendencias: [] })).toEqual({ version: 1, state: null });
  const visao: Visao = {
    registros: [
      {
        type: "perfis_painel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        version: 2,
        fields: { state: "minha versão" },
        epoca: "1",
        apos: "operacao",
        situacao: "em_conflito",
      },
    ],
    pendencias: [
      {
        operationId: "operacao",
        entityId: ID_DO_ESTADO_DO_PAINEL,
        command: "mudarPainel",
        estado: "conflito",
        criadaEm: "2026-12-27T12:00:00.000Z",
        changes: { state: { seen: null, next: "minha versão" } },
        recibo: null,
        recusa: null,
        atual: { version: 3, epoca: "1", fields: { state: "outra versão" } },
      },
    ],
  };
  expect(perfisNaCopia(visao)).toEqual({
    version: 2,
    state: "minha versão",
    conflito: { outro: "outra versão" },
  });
});
