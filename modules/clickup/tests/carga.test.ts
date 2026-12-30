import { expect, it } from "vitest";
import {
  concluirCarga,
  type EstadoDaCarga,
  iniciarCarga,
  receberPagina,
  retirarConexao,
  type TarefaDaOrigem,
} from "../dominio.ts";

const vazio = (): EstadoDaCarga => ({ tarefas: [], cargas: [] });
const tarefa = (id: string, list = "lista"): TarefaDaOrigem => ({
  id,
  workspace: "trabalho",
  space: "espaco",
  list,
  title: `Sintética ${id}`,
  originalStatus: "Aberta",
  statusType: "open",
  dueAt: null,
  closedAt: null,
});
const carregar = (estado: EstadoDaCarga, conexao: string, tarefas: readonly TarefaDaOrigem[]) =>
  concluirCarga(
    receberPagina(
      iniciarCarga(estado, conexao, "trabalho", ["lista"]),
      conexao,
      "trabalho",
      0,
      tarefas,
      true,
    ),
    conexao,
    "trabalho",
  );

it("a mesma tarefa por duas conexões aparece uma vez e sobrevive à revogação de uma", () => {
  const a = carregar(vazio(), "a", [tarefa("1")]);
  const b = carregar(a, "b", [tarefa("1")]);
  expect(b.tarefas).toHaveLength(1);
  expect(b.tarefas[0]?.acessos.map(({ conexao }) => conexao)).toEqual(["a", "b"]);
  const semA = retirarConexao(b, "a");
  expect(semA.tarefas).toHaveLength(1);
  expect(semA.tarefas[0]?.acessos.map(({ conexao }) => conexao)).toEqual(["b"]);
  expect(retirarConexao(semA, "b").tarefas).toEqual([]);
});

it("retoma 201 itens sem repetir páginas, sem substituir a coleção antes do fim", () => {
  const anterior = carregar(vazio(), "a", [tarefa("anterior")]);
  const itens = Array.from({ length: 201 }, (_, i) => tarefa(String(i)));
  let estado = iniciarCarga(anterior, "a", "trabalho", ["lista"]);
  estado = receberPagina(estado, "a", "trabalho", 0, itens.slice(0, 100), false);
  const retomada = iniciarCarga(estado, "a", "trabalho", ["lista"]);
  expect(retomada).toBe(estado);
  expect(receberPagina(retomada, "a", "trabalho", 0, itens.slice(0, 100), false)).toBe(retomada);
  expect(retomada.tarefas.map(({ id }) => id)).toEqual(["anterior"]);
  expect(() => concluirCarga(retomada, "a", "trabalho")).toThrow("A carga ainda não terminou.");
  estado = receberPagina(retomada, "a", "trabalho", 1, itens.slice(100, 200), false);
  estado = receberPagina(estado, "a", "trabalho", 2, itens.slice(200), true);
  const concluida = concluirCarga(estado, "a", "trabalho");
  expect(concluida.tarefas).toHaveLength(201);
  expect(new Set(concluida.tarefas.map(({ id }) => id)).size).toBe(201);
  expect(concluida.tarefas.some(({ id }) => id === "anterior")).toBe(false);
});

it("uma página fora de ordem não remove tarefas e só listas escolhidas entram", () => {
  const anterior = carregar(vazio(), "a", [tarefa("anterior")]);
  const estado = iniciarCarga(anterior, "a", "trabalho", ["lista"]);
  expect(() => receberPagina(estado, "a", "trabalho", 1, [], true)).toThrow(
    "Página fora de ordem.",
  );
  expect(estado.tarefas.map(({ id }) => id)).toEqual(["anterior"]);
  const pronto = receberPagina(
    estado,
    "a",
    "trabalho",
    0,
    [tarefa("minha"), tarefa("outra", "não escolhida")],
    true,
  );
  expect(concluirCarga(pronto, "a", "trabalho").tarefas.map(({ id }) => id)).toEqual(["minha"]);
});

it("dados de outro espaço de trabalho não entram numa carga", () => {
  const estado = iniciarCarga(vazio(), "a", "trabalho", ["lista"]);
  expect(() =>
    receberPagina(estado, "a", "trabalho", 0, [{ ...tarefa("1"), workspace: "outro" }], true),
  ).toThrow("Tarefa inválida.");
  expect(estado.tarefas).toEqual([]);
});

it("agrupa os tipos conhecidos e mantém desconhecidos em andamento", async () => {
  const { agruparSituacao } = await import("../dominio.ts");
  expect(["open", "not_started", "closed", "done", "personalizado"].map(agruparSituacao)).toEqual([
    "open",
    "open",
    "done",
    "done",
    "in_progress",
  ]);
});
