import { diaCivil, fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  contarConcluidasHoje,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  prazoDaEscolha,
  recusaDaTarefa,
  type Tarefa,
  type TarefaDoDia,
} from "../dominio.ts";

const tarefa = (dados: Omit<Partial<Tarefa>, "id"> & { id: string }) =>
  ({ version: 1, title: "t", description: "", due_on: null, status: "open", ...dados }) as Tarefa;

describe("regras da tarefa", () => {
  it("recusa título só com espaços e dia que não existe", () => {
    expect(recusaDaTarefa({ title: " \n\t " })).toBe("O título não pode ficar em branco.");
    expect(recusaDaTarefa({ due_on: "2026-02-30" })).toBe("Essa data não existe.");
    expect(recusaDaTarefa({ title: "ok", due_on: null })).toBeNull();
    expect(recusaDaTarefa({ description: "" })).toBeNull();
  });

  it("ordena por prazo, sem prazo no fim, e desempata pelo identificador", () => {
    const linhas = [
      tarefa({ id: "4" }),
      tarefa({ id: "3", due_on: "2026-04-01" as Tarefa["due_on"] }),
      tarefa({ id: "2", due_on: "2026-03-20" as Tarefa["due_on"] }),
      tarefa({ id: "1" }),
    ];

    expect(montarListaDeTarefas(linhas).tarefas.map((item) => item.id)).toEqual([
      "2",
      "3",
      "1",
      "4",
    ]);
  });
});

describe("tarefas de hoje", () => {
  const hoje = diaCivil("2026-03-16");
  const NO_DIA = "2026-03-16T14:00:00Z";
  const DIA_ANTERIOR = "2026-03-15T14:00:00Z";
  const doDia = (tarefas: TarefaDoDia[], regiao = "America/Sao_Paulo") =>
    montarTarefasDeHoje({ hoje, fuso: fuso(regiao), tarefas });
  const com = (
    id: string,
    due_on: string | null,
    status: Tarefa["status"] = "open",
    concluida = NO_DIA,
  ): TarefaDoDia => ({
    ...tarefa({ id, due_on: due_on as Tarefa["due_on"], status }),
    completed_at: status === "done" ? instante(concluida) : null,
  });
  const marcas = (montado: ReturnType<typeof doDia>) =>
    montado.tarefas.map((item) => [item.id, item.atrasada]);

  it("põe as atrasadas em aberto antes das de hoje, e só elas como atrasadas", () => {
    const montado = doDia([
      com("1", "2026-03-16"),
      com("2", "2026-03-15"),
      com("3", "2026-03-16", "done"),
      com("4", "2026-03-10"),
    ]);

    expect(marcas(montado)).toEqual([
      ["4", true],
      ["2", true],
      ["1", false],
      ["3", false],
    ]);
  });

  it("deixa de fora amanhã, sem data e atrasada concluída em outro dia", () => {
    const montado = doDia([
      com("1", "2026-03-17", "done"),
      com("2", null, "done"),
      com("3", "2026-03-10", "done", DIA_ANTERIOR),
    ]);

    expect(montado.tarefas).toEqual([]);
  });

  it("mantém a atrasada concluída hoje na mesma posição, sem a marca de atrasada", () => {
    const montado = doDia([
      com("1", "2026-03-16"),
      com("2", "2026-03-15"),
      com("4", "2026-03-10", "done"),
    ]);

    expect(marcas(montado)).toEqual([
      ["4", false],
      ["2", true],
      ["1", false],
    ]);
  });

  it("conta como concluídas as de hoje e as atrasadas concluídas hoje", () => {
    const montado = doDia([
      com("1", "2026-03-16", "done", DIA_ANTERIOR),
      com("2", "2026-03-16"),
      com("3", "2026-03-15"),
      com("4", "2026-03-15", "done"),
      com("5", "2026-03-10", "done", DIA_ANTERIOR),
    ]);

    expect(montado).toMatchObject({ concluidas: 2, abertas: 2, hoje: "2026-03-16" });
  });

  it("no progresso do Painel conta só as conclusões feitas hoje", () => {
    const montado = doDia([
      com("1", "2026-03-16", "done", DIA_ANTERIOR),
      com("2", "2026-03-16"),
      com("3", "2026-03-15", "done"),
    ]);
    expect(contarConcluidasHoje(montado)).toBe(1);
  });

  it("decide o dia da conclusão pelo fuso da conta", () => {
    // 23h30 do dia 15 em São Paulo; 15h30 do dia 16 em Auckland.
    const noite = [com("1", "2026-03-10", "done", "2026-03-16T02:30:00Z")];
    // 00h30 do dia 16 em Auckland; 8h30 do dia 15 em São Paulo.
    const manha = [com("1", "2026-03-10", "done", "2026-03-15T11:30:00Z")];

    expect(doDia(noite).concluidas).toBe(0);
    expect(doDia(noite, "Pacific/Auckland").concluidas).toBe(1);
    expect(doDia(manha).concluidas).toBe(0);
    expect(doDia(manha, "Pacific/Auckland").concluidas).toBe(1);
  });

  it("vira hoje, amanhã ou sem data a partir do dia da conta", () => {
    expect(prazoDaEscolha("hoje", diaCivil("2026-12-31"))).toBe("2026-12-31");
    expect(prazoDaEscolha("amanha", diaCivil("2026-12-31"))).toBe("2027-01-01");
    expect(prazoDaEscolha("sem_data", diaCivil("2026-12-31"))).toBeNull();
  });
});
