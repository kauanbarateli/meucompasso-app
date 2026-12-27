import { identificador } from "@app/base/identificadores";
import { diaCivil, fuso, instante } from "@app/base/tempo";
import { selecionarPrioridadesDoDia } from "@app/painel/dominio";
import { describe, expect, it } from "vitest";
import { respostaTarefasDoSeuDia } from "../contrato.ts";
import { montarTarefasDoSeuDia, type TarefaDoDia } from "../dominio.ts";
import { tarefasDoSeuDia } from "../local.ts";

const agora = instante("2027-03-16T12:00:00Z");
const zona = fuso("America/Sao_Paulo");
const tarefa = (n: number): TarefaDoDia => ({
  id: identificador(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`),
  version: 1,
  title: `Tarefa ${n}`,
  description: "",
  due_on: diaCivil(n % 2 ? "2027-03-16" : "2027-03-17"),
  due_time: n % 3 ? "10:00" : null,
  status: "open",
  completed_at: null,
});
describe("tarefas de Seu dia", () => {
  it("garante hora nula na origem quando não há hora", () => {
    const { due_time: _anterior, ...semHora } = tarefa(1);
    const linhas = montarTarefasDoSeuDia([semHora], agora, zona);
    expect(linhas[0]?.due_time).toBeNull();
    const resposta = { hoje: "2027-03-16", fuso: zona, tarefas: linhas };
    expect(respostaTarefasDoSeuDia.safeParse(resposta).success).toBe(true);
    const { due_time: _hora, ...semCampo } = linhas[0] ?? tarefa(1);
    expect(respostaTarefasDoSeuDia.safeParse({ ...resposta, tarefas: [semCampo] }).success).toBe(
      false,
    );
  });

  it("a cópia local usa a mesma seleção e não traz tarefas excluídas", async () => {
    const tarefas = Array.from({ length: 8 }, (_, i) => tarefa(i + 1));
    tarefas.push({ ...tarefa(20), deleted_at: agora });
    const leitura = { listar: async () => tarefas, procurar: async () => null };
    const resposta = await tarefasDoSeuDia(leitura, { agora, fuso: zona });
    expect(resposta.tarefas).toEqual(montarTarefasDoSeuDia(tarefas, agora, zona));
  });
  it("seleciona seis abertas com a ordem comum e exclui concluídas e sem prazo", () => {
    const tarefas = Array.from({ length: 9 }, (_, i) => tarefa(i + 1));
    const excluidas: TarefaDoDia[] = [
      { ...tarefa(20), status: "done" },
      { ...tarefa(21), due_on: null },
    ];
    const esperado = selecionarPrioridadesDoDia(
      tarefas.map((t) => ({
        ...t,
        registro: `tarefa:${t.id}`,
        titulo: t.title,
        dia: t.due_on ?? diaCivil("2027-03-16"),
        hora: t.due_time ?? null,
      })),
      agora,
      zona,
      6,
    ).map((t) => t.id);
    expect(montarTarefasDoSeuDia([...tarefas, ...excluidas], agora, zona).map((t) => t.id)).toEqual(
      esperado,
    );
  });
});
