import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  agora,
  linhasDeDemonstracao,
  rotinaDeDemonstracao,
} from "../telas/conheca/demonstracao.ts";

describe("dados fictícios da demonstração", () => {
  it("enchem o bloco de hoje com uma atrasada, duas feitas e o resto em aberto", () => {
    const linhas = linhasDeDemonstracao(diaCivil("2026-03-10"));
    expect(linhas.length).toBeGreaterThanOrEqual(5);
    expect(linhas.length).toBeLessThanOrEqual(6);
    const atrasadas = linhas.filter((t) => t.due_on < "2026-03-10" && t.status === "open");
    expect(atrasadas).toHaveLength(1);
    expect(linhas.filter((t) => t.status === "done" && t.completed_at)).toHaveLength(2);
    // A primeira tarefa e a vizinha no começo da demonstração.
    expect(linhas.slice(0, 2).map((t) => [t.due_on, t.status])).toEqual([
      ["2026-03-09", "open"],
      ["2026-03-10", "open"],
    ]);
  });

  it("as marcas alimentam a meta da semana do Painel sem dias futuros", () => {
    const habitos = rotinaDeDemonstracao();
    const dias = habitos.flatMap((habito) => habito.marcas);
    expect(new Set(habitos.map((habito) => habito.id)).size).toBe(habitos.length);
    expect(dias.every((dia) => dia <= agora.slice(0, 10))).toBe(true);
    expect(dias.filter((dia) => dia >= "2026-03-16")).toHaveLength(7);
  });
});
