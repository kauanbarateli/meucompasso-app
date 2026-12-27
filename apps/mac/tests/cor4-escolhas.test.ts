import type { Visao } from "@app/sync/motor";
import { expect, it } from "vitest";
import { escolhasDaFila } from "../pacote/escolhas-da-fila.ts";

it.each(["corrigir", "atencao", "defeito"] as const)(
  "oferece a pergunta da exclusão após parada %s, inclusive criação",
  (estado) => {
    for (const command of ["editarTarefa", "criarTarefa"]) {
      const comum = {
        entityId: "tarefa-sintetica",
        criadaEm: "2026-12-27T12:00:00.000Z",
        changes: {},
        recibo: null,
        recusa: null,
        atual: { version: 2, epoca: "1", fields: { title: "Texto do outro aparelho" } },
      };
      const visao: Visao = {
        registros: [],
        pendencias: [
          { ...comum, operationId: "primeira", command, estado },
          { ...comum, operationId: "exclusao", command: "excluirTarefa", estado: "pendente" },
        ],
      };
      expect(escolhasDaFila(visao).conflitos).toEqual([
        expect.objectContaining({
          acaoDaFila: "exclusao",
          exclusaoOperacao: "exclusao",
          campos: expect.arrayContaining([
            expect.objectContaining({ campo: "title", outro: "Texto do outro aparelho" }),
          ]),
        }),
      ]);
    }
  },
);
