import type { Situacao } from "@app/tarefas/dominio";
import { describe, expect, it } from "vitest";
import {
  corDoProjeto,
  fraseDasCanceladas,
  fraseDoProgresso,
  PARES_DE_COR,
  porEntrega,
  progresso,
  progressoDoProjeto,
  selecionarFolhas,
} from "../dominio";

const repetir = (situacao: Situacao, vezes: number): Situacao[] => Array(vezes).fill(situacao);

describe("progresso", () => {
  it("seis concluídas de oito são 75%", () => {
    const lido = progresso([...repetir("done", 6), "open", "paused"]);
    expect(lido).toEqual({ concluidas: 6, contam: 8, canceladas: 0, porcentagem: 75 });
    expect(fraseDoProgresso(lido)).toBe("6 de 8 tarefas");
  });

  it("cancelada sai da conta e é dita à parte", () => {
    const lido = progresso([...repetir("done", 6), "open", "cancelled"]);
    expect(lido).toEqual({ concluidas: 6, contam: 7, canceladas: 1, porcentagem: 85 });
    expect(fraseDoProgresso(lido)).toBe("6 de 7 tarefas");
    expect(fraseDasCanceladas(lido)).toBe("1 tarefa cancelada fica fora da conta.");
  });

  it("sem tarefa que conte não há porcentagem, nem 0%", () => {
    for (const situacoes of [[], repetir("cancelled", 2)]) {
      const lido = progresso(situacoes);
      expect(lido.porcentagem).toBeNull();
      expect(fraseDoProgresso(lido)).toBe("Sem etapas");
    }
  });

  it("só mostra 100% com tudo concluído", () => {
    expect(progresso([...repetir("done", 199), "open"]).porcentagem).toBe(99);
  });
});

it("as entregas vão por dia e hora, sem hora por último no dia", () => {
  const de = (title: string, due_on: string | null, due_time: string | null = null) => ({
    title,
    due_on,
    due_time,
    status: "open" as const,
  });
  const ordenadas = [
    de("sem prazo", null),
    de("dia 18", "2026-03-18"),
    de("sem hora", "2026-03-17"),
    de("às 9h", "2026-03-17", "09:00"),
  ].sort(porEntrega);
  expect(ordenadas.map(({ title }) => title)).toEqual(["às 9h", "sem hora", "dia 18", "sem prazo"]);
});

it("a cor é sempre a mesma para o mesmo projeto e cabe nos pares", () => {
  const id = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0b01";
  expect(corDoProjeto(id)).toBe(corDoProjeto(id));
  expect(corDoProjeto(id)).toBeGreaterThanOrEqual(0);
  expect(corDoProjeto(id)).toBeLessThan(PARES_DE_COR);
});

it("identifica a base de aulas, inclusive quando ainda não há nenhuma", () => {
  expect(fraseDoProgresso({ ...progresso([]), base: "aulas" })).toBe("Sem aulas");
  expect(fraseDoProgresso({ ...progresso(["done", "open"]), base: "aulas" })).toBe("1 de 2 aulas");
});

it("troca a base do projeto pelas aulas e volta às tarefas quando não há curso", () => {
  expect(progressoDoProjeto(["done", "open"], ["done", "open", "open"])).toMatchObject({
    base: "aulas",
    concluidas: 1,
    contam: 3,
    porcentagem: 33,
  });
  expect(fraseDoProgresso(progressoDoProjeto(["done"], []))).toBe("Sem aulas");
  expect(fraseDoProgresso(progressoDoProjeto(["done", "open"], null))).toBe("1 de 2 tarefas");
});

it("as folhas mostram até três tarefas em aberto por prazo e não alteram a lista", () => {
  const tarefas = [
    { id: "sem-prazo", title: "Sem prazo", status: "open" as const, due_on: null, due_time: null },
    { id: "feita", title: "Feita", status: "done" as const, due_on: "2026-03-15", due_time: null },
    {
      id: "pausada",
      title: "Pausada",
      status: "paused" as const,
      due_on: "2026-03-17",
      due_time: null,
    },
    {
      id: "depois",
      title: "Depois",
      status: "open" as const,
      due_on: "2026-03-19",
      due_time: null,
    },
    {
      id: "antes",
      title: "Antes",
      status: "in_progress" as const,
      due_on: "2026-03-17",
      due_time: "09:00",
    },
    {
      id: "cancelada",
      title: "Cancelada",
      status: "cancelled" as const,
      due_on: "2026-03-14",
      due_time: null,
    },
  ];
  expect(selecionarFolhas(tarefas).map((tarefa) => tarefa.id)).toEqual([
    "antes",
    "pausada",
    "depois",
  ]);
  expect(tarefas[0]?.id).toBe("sem-prazo");
  expect(selecionarFolhas(tarefas.slice(0, 2)).map((tarefa) => tarefa.id)).toEqual(["sem-prazo"]);
  expect(selecionarFolhas([])).toEqual([]);
  expect(selecionarFolhas(tarefas.filter((tarefa) => tarefa.status === "done"))).toEqual([]);
});
