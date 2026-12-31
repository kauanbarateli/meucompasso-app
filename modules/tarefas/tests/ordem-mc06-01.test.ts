import { diaCivil } from "@app/base/tempo";
import { expect, it } from "vitest";
import { montarListaDeTarefas, type Tarefa } from "../dominio.ts";

it("ordena tarefas do mesmo dia pela hora e deixa as sem hora por último", () => {
  const base = {
    version: 1,
    title: "Tarefa",
    description: "",
    due_on: diaCivil("2026-03-16"),
    status: "open",
  };
  const tarefas = [
    { ...base, id: "1", due_time: null },
    { ...base, id: "2", due_time: "14:00" },
    { ...base, id: "3", due_time: "08:30" },
  ] as Tarefa[];
  expect(montarListaDeTarefas(tarefas).tarefas.map((tarefa) => tarefa.id)).toEqual(["3", "2", "1"]);
});
