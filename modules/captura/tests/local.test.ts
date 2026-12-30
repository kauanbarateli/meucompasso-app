/** A lista das capturas que só andam com a pessoa, sobre a fila do Mac. */
import type { Visao } from "@app/sync/motor";
import { describe, expect, it } from "vitest";
import { presasDoMotor } from "../local.ts";

const ID = "01990000-0000-7000-8000-000000000001";

const guardada = (epocaDaPartida: string) =>
  ({
    operationId: "operacao",
    entityId: ID,
    command: "editarCaptura",
    estado: "conferir",
    criadaEm: "2026-03-16T10:00:00.000Z",
    changes: { text: { seen: "Antes", next: "Ideia escrita no avião" } },
    recibo: null,
    recusa: null,
    atual: { version: 1, fields: { text: "Antes" }, epoca: "epoca-2" },
    partida: { version: 1, epoca: epocaDaPartida },
  }) as Visao["pendencias"][number];

describe("cópia refeita antes do envio", () => {
  it("a captura aparece com o texto e o motivo", () => {
    expect(presasDoMotor({ registros: [], pendencias: [guardada("epoca-1")] })).toMatchObject([
      {
        id: ID,
        operacao: "operacao",
        emConflito: false,
        motivo: "A cópia deste Mac foi refeita antes do envio. Copie o texto e confira a captura.",
        texto: "Ideia escrita no avião",
      },
    ]);
  });

  it("a que só espera o envio não aparece", () => {
    expect(presasDoMotor({ registros: [], pendencias: [guardada("epoca-2")] })).toEqual([]);
  });
});
