import type { Contexto, FonteDePergunta, ModuloNoServidor } from "@app/servidor/modulo";
import { describe, expect, it, vi } from "vitest";
import { perguntarAoRegistro, registrarPerguntas } from "../lib/perguntas.ts";

const contexto = { alcanca: () => true } as Contexto;
function modulo(id: string, fontes: FonteDePergunta[]) {
  return { id, perguntas: fontes } as ModuloNoServidor;
}
function fonte(ler: FonteDePergunta["ler"]): FonteDePergunta {
  return { tipo: "hoje", titulo: "Tarefas", capacidade: "tarefas.ler", ler };
}

describe("perguntas registradas", () => {
  it("não consulta a fonte que não recebeu permissão", async () => {
    const ler = vi.fn(async () => ({ total: 0, registros: [] }));
    const fontes = registrarPerguntas([modulo("tarefas", [fonte(ler)])]);
    expect(await perguntarAoRegistro(contexto, fontes, "hoje", async () => false)).toEqual({
      situacao: "sem_permissao",
      fonte: "Tarefas",
    });
    expect(ler).not.toHaveBeenCalled();
  });
  it("sem capacidade nem consulta a regra ou a fonte", async () => {
    const ler = vi.fn(async () => ({ total: 0, registros: [] }));
    const permitida = vi.fn(async () => true);
    const fontes = registrarPerguntas([modulo("tarefas", [fonte(ler)])]);
    expect(
      await perguntarAoRegistro({ ...contexto, alcanca: () => false }, fontes, "hoje", permitida),
    ).toEqual({ situacao: "sem_permissao", fonte: "Tarefas" });
    expect(ler).not.toHaveBeenCalled();
    expect(permitida).not.toHaveBeenCalled();
  });
  it("usa a contagem e as referências que vieram da fonte autorizada", async () => {
    const ler = vi.fn(async () => ({ total: 0, registros: [] }));
    const fontes = registrarPerguntas([modulo("tarefas", [fonte(ler)])]);
    expect(await perguntarAoRegistro(contexto, fontes, "hoje", async () => true)).toEqual({
      situacao: "encontrada",
      fonte: "Tarefas",
      total: 0,
      registros: [],
    });
  });
  it("recusa o Cofre e duas fontes com o mesmo tipo na montagem", () => {
    const item = fonte(async () => ({ total: 0, registros: [] }));
    expect(() => registrarPerguntas([modulo("cofre", [item])])).toThrow(/Cofre/);
    expect(() => registrarPerguntas([modulo("tarefas", [item]), modulo("outra", [item])])).toThrow(
      /repetida/,
    );
  });
});
