import { describe, expect, it } from "vitest";
import {
  cancelamentoDeTarefa,
  conclusaoDeTarefa,
  edicaoDeTarefa,
  exclusaoDeTarefa,
  inicioDeTarefa,
  novaTarefa,
  pausaDeTarefa,
  reaberturaDeTarefa,
  restauracaoDeTarefa,
} from "../contrato.ts";

const base = { title: "Tarefa", description: "", due_on: "2026-03-16" };

describe("contrato de tarefas", () => {
  it("limita título e descrição por caracteres e aceita os limites", () => {
    expect(
      novaTarefa.safeParse({ ...base, title: "a".repeat(200), description: "d".repeat(10000) })
        .success,
    ).toBe(true);
    expect(novaTarefa.safeParse({ ...base, title: "a".repeat(201) }).success).toBe(false);
    expect(edicaoDeTarefa.safeParse({ description: "d".repeat(10001) }).success).toBe(false);
  });
  it("aceita apenas hora válida e exige dia quando informado sem prazo", () => {
    expect(novaTarefa.safeParse({ ...base, due_time: "08:30" }).success).toBe(true);
    expect(novaTarefa.safeParse({ ...base, due_on: null, due_time: "08:30" }).success).toBe(false);
    expect(novaTarefa.safeParse({ ...base, due_time: "24:00" }).success).toBe(false);
    expect(edicaoDeTarefa.safeParse({ due_on: null, due_time: "08:30" }).success).toBe(false);
    expect(edicaoDeTarefa.safeParse({ due_time: "08:30" }).success).toBe(false);
    expect(edicaoDeTarefa.safeParse({ due_time: null }).success).toBe(false);
    expect(edicaoDeTarefa.safeParse({ due_time: "08:30", due_on: "2026-03-16" }).success).toBe(
      true,
    );
    expect(edicaoDeTarefa.safeParse({ due_on: null }).success).toBe(true);
  });
  it("valida o destino de cada comando de situação", () => {
    for (const [esquema, destino] of [
      [inicioDeTarefa, "in_progress"],
      [pausaDeTarefa, "paused"],
      [cancelamentoDeTarefa, "cancelled"],
      [conclusaoDeTarefa, "done"],
      [reaberturaDeTarefa, "open"],
    ] as const) {
      expect(esquema.safeParse({ status: destino }).success).toBe(true);
      expect(esquema.safeParse({ status: "outro" }).success).toBe(false);
    }
  });
  it("distingue a marca de exclusão da de restauração", () => {
    expect(exclusaoDeTarefa.safeParse({}).success).toBe(true);
    expect(exclusaoDeTarefa.safeParse({ deleted: true }).success).toBe(false);
    expect(exclusaoDeTarefa.safeParse({ deleted: false }).success).toBe(false);
    expect(restauracaoDeTarefa.safeParse({ deleted: false }).success).toBe(true);
    expect(restauracaoDeTarefa.safeParse({ deleted: true }).success).toBe(false);
  });
});
