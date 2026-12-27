import type { ModeloDeRegra, ModuloNoServidor, RiscoDaAcao } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { registrarRegras } from "../lib/regras.ts";

const modulo = (id: string, risco: RiscoDaAcao) =>
  ({
    id,
    regras: [{ nome: `${id}.teste`, risco, modulos: [id] } as ModeloDeRegra],
  }) as unknown as ModuloNoServidor;

it("só o que se desfaz vira regra, e nada do Cofre", () => {
  expect([...registrarRegras([modulo("tarefas", "reversivel")]).keys()]).toEqual(["tarefas.teste"]);
  for (const risco of ["externa", "financeira"] as const)
    expect(() => registrarRegras([modulo("financas", risco)])).toThrow("se desfaz");
  expect(() => registrarRegras([modulo("cofre", "reversivel")])).toThrow("Cofre");
});
