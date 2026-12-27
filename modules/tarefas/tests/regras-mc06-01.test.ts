import { diaCivil, diaCivilDe, fuso, instante, somarDias } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  agruparTarefas,
  montarTarefasDeHoje,
  podeExcluirTarefa,
  podeRestaurarTarefa,
  type Tarefa,
  transicaoDaTarefa,
} from "../dominio.ts";

const tarefa = (id: string, due_on: string | null, status: Tarefa["status"] = "open") =>
  ({ id, version: 1, title: "Tarefa", description: "", due_on, status }) as Tarefa;

describe("situação da tarefa", () => {
  it("permite iniciar, pausar e retomar e concluir tarefas ativas", () => {
    expect(transicaoDaTarefa("open", "iniciar")).toBe("in_progress");
    expect(transicaoDaTarefa("in_progress", "pausar")).toBe("paused");
    expect(transicaoDaTarefa("paused", "iniciar")).toBe("in_progress");
    for (const situacao of ["open", "in_progress", "paused"] as const) {
      expect(transicaoDaTarefa(situacao, "concluir")).toBe("done");
      expect(transicaoDaTarefa(situacao, "cancelar")).toBe("cancelled");
    }
  });
  it("reabre tarefa concluída ou cancelada e recusa passagens incompatíveis", () => {
    expect(transicaoDaTarefa("done", "reabrir")).toBe("open");
    expect(transicaoDaTarefa("cancelled", "reabrir")).toBe("open");
    expect(transicaoDaTarefa("open", "pausar")).toBeNull();
    expect(transicaoDaTarefa("done", "iniciar")).toBeNull();
    expect(transicaoDaTarefa("cancelled", "concluir")).toBeNull();
  });
});

describe("grupos da lista", () => {
  const regiao = fuso("America/Sao_Paulo");
  const dia = diaCivil("2026-03-16");
  const anterior = diaCivil("2026-03-15");
  const concluida = (id: string, fim: string) => ({
    ...tarefa(id, anterior, "done"),
    completed_at: instante(fim),
  });
  const gruposDe = (
    tarefas: Parameters<typeof montarTarefasDeHoje>[0]["tarefas"],
    hoje = dia,
    zona = regiao,
  ) =>
    agruparTarefas(tarefas, hoje, zona).map(({ grupo, tarefas }) => [
      grupo,
      tarefas.map(({ id }) => id),
    ]);

  it("separa atrasada aberta, concluída hoje e concluída antes sem perder a ordem dos grupos", () => {
    const tarefas = [
      { ...tarefa("1", anterior, "paused"), completed_at: null },
      concluida("2", "2026-03-16T12:00:00Z"),
      concluida("3", "2026-03-15T12:00:00Z"),
      { ...tarefa("4", dia), completed_at: null },
      { ...tarefa("5", null), completed_at: null },
    ];
    expect(gruposDe(tarefas)).toEqual([
      ["atrasadas", ["1"]],
      ["hoje", ["2", "4"]],
      ["sem_data", ["5"]],
      ["concluidas_antes", ["3"]],
    ]);
    expect(
      montarTarefasDeHoje({ tarefas, hoje: dia, fuso: regiao }).tarefas.map(({ id, atrasada }) => [
        id,
        atrasada,
      ]),
    ).toEqual([
      ["1", true],
      ["2", false],
      ["4", false],
    ]);
  });

  it("move a feita para Concluídas antes quando vira o dia da conta", () => {
    const tarefas = [concluida("1", "2026-03-16T03:01:00Z")];
    const amanha = somarDias(dia, 1);
    expect(gruposDe(tarefas)).toEqual([["hoje", ["1"]]]);
    expect(gruposDe(tarefas, amanha)).toEqual([["concluidas_antes", ["1"]]]);
    expect(montarTarefasDeHoje({ tarefas, hoje: amanha, fuso: regiao }).tarefas).toEqual([]);
  });

  it("usa o fuso da conta para dizer se a conclusão aconteceu hoje", () => {
    const tarefas = [concluida("1", "2026-03-16T03:01:00Z")];
    const agora = instante("2026-03-16T04:10:00Z");
    const outraZona = fuso("America/New_York");
    expect(gruposDe(tarefas, diaCivilDe(agora, regiao), regiao)).toEqual([["hoje", ["1"]]]);
    const hoje = diaCivilDe(agora, outraZona);
    expect(gruposDe(tarefas, hoje, outraZona)).toEqual([["concluidas_antes", ["1"]]]);
    expect(montarTarefasDeHoje({ tarefas, hoje, fuso: outraZona }).tarefas).toEqual([]);
  });

  it("separa prazos e retira canceladas dos grupos", () => {
    const grupos = agruparTarefas(
      [
        tarefa("4", null),
        tarefa("2", "2026-03-16"),
        tarefa("3", "2026-03-17"),
        tarefa("1", "2026-03-15"),
        tarefa("5", "2026-03-16", "cancelled"),
      ],
      diaCivil("2026-03-16"),
      regiao,
    );
    expect(grupos.map(({ grupo, tarefas }) => [grupo, tarefas.map(({ id }) => id)])).toEqual([
      ["atrasadas", ["1"]],
      ["hoje", ["2"]],
      ["proximas", ["3"]],
      ["sem_data", ["4"]],
    ]);
  });
  it("omite grupos vazios", () => {
    expect(
      agruparTarefas([tarefa("1", null)], diaCivil("2026-03-16"), regiao).map((g) => g.grupo),
    ).toEqual(["sem_data"]);
  });
});

describe("restauração", () => {
  it("permite restaurar por até 30 dias, sem aceitar exclusão no futuro", () => {
    const excluida = instante("2026-01-01T12:00:00Z");
    expect(podeRestaurarTarefa(excluida, instante("2026-01-31T11:59:59Z"))).toBe(true);
    expect(podeRestaurarTarefa(excluida, instante("2026-01-31T12:00:00Z"))).toBe(false);
    expect(podeRestaurarTarefa(excluida, instante("2025-12-31T12:00:00Z"))).toBe(false);
    expect(podeRestaurarTarefa(null, instante("2026-01-10T12:00:00Z"))).toBe(false);
  });
});

it("conta em andamento e pausadas como abertas e retira canceladas do Painel", () => {
  const base = [
    tarefa("1", "2026-03-15", "in_progress"),
    tarefa("2", "2026-03-16", "paused"),
    tarefa("3", "2026-03-16", "cancelled"),
  ];
  const resultado = montarTarefasDeHoje({
    hoje: diaCivil("2026-03-16"),
    fuso: fuso("America/Sao_Paulo"),
    tarefas: base.map((t) => ({ ...t, completed_at: null })),
  });
  expect(resultado.abertas).toBe(2);
  expect(resultado.concluidas).toBe(0);
  expect(resultado.tarefas.map((t) => t.id)).toEqual(["1", "2"]);
});

it("uma tarefa já excluída não pode ser excluída novamente", () => {
  expect(podeExcluirTarefa(null)).toBe(true);
  expect(podeExcluirTarefa(instante("2026-01-01T12:00:00Z"))).toBe(false);
});
