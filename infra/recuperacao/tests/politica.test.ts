import { describe, expect, it } from "vitest";
import { avaliarCopia, proximaReserva } from "../../../packages/base/politica-da-copia.ts";

describe("limites da cópia", () => {
  it.each([
    [null, "sem_pendencia", false],
    [29 * 60_000 + 59_999, "normal", false],
    [30 * 60_000, "alerta", false],
    [45 * 60_000, "incidente", false],
    [53 * 60_000 + 59_000, "incidente", false],
    [54 * 60_000, "pausada", true],
  ] as const)("idade %s decide %s", (idade, situacao, interromperGravacoes) => {
    expect(avaliarCopia(idade, true)).toEqual({ situacao, interromperGravacoes });
  });

  it("desliga a proteção por interruptor e volta ao normal quando a pendência é copiada", () => {
    expect(avaliarCopia(55 * 60_000, false)).toEqual({
      situacao: "incidente",
      interromperGravacoes: false,
    });
    expect(avaliarCopia(null, true)).toEqual({
      situacao: "sem_pendencia",
      interromperGravacoes: false,
    });
  });

  it("repete a reserva em dez minutos e não a agenda sem mudança", () => {
    const inicio = new Date("2026-12-27T10:00:00Z");
    expect(proximaReserva(inicio, inicio, true)?.toISOString()).toBe("2026-12-27T10:10:00.000Z");
    expect(proximaReserva(inicio, null, true)?.toISOString()).toBe(inicio.toISOString());
    expect(proximaReserva(inicio, inicio, false)).toBeNull();
  });
});
