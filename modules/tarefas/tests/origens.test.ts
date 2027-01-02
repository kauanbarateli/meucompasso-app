import { identificador } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { criarRegistroDeOrigens } from "../servidor.ts";

const titular = identificador("01000000-0000-7000-8000-000000000001");
const contexto = {
  titular,
  fuso: fuso("UTC"),
  agora: instante("2026-03-16T12:00:00Z"),
} as Contexto;
const tarefa = {
  id: identificador("01000000-0000-7000-8000-000000000002"),
  version: 1,
  title: "Tarefa sintética",
  description: "",
  due_on: null,
  status: "open" as const,
};

it("reúne origens independentes e conserva a situação original", async () => {
  const registro = criarRegistroDeOrigens([
    {
      id: "estudos",
      nome: "Estudos",
      async listar(recebido) {
        expect(recebido.titular).toBe(titular);
        expect("banco" in recebido).toBe(false);
        return [{ tarefa, situacaoOriginal: "Aberta" }];
      },
    },
  ]);
  expect(await registro.listar(contexto)).toEqual({
    tarefas: [{ tarefa, origem: { id: "estudos", nome: "Estudos", situacaoOriginal: "Aberta" } }],
    indisponiveis: [],
  });
  expect(await criarRegistroDeOrigens([]).listar(contexto)).toEqual({
    tarefas: [],
    indisponiveis: [],
  });
});

it("isola falha e demora das outras origens e cancela a espera", async () => {
  let sinal: AbortSignal | undefined;
  const registro = criarRegistroDeOrigens(
    [
      {
        id: "disponivel",
        nome: "Disponível",
        async listar() {
          return [{ tarefa, situacaoOriginal: "Aberta" }];
        },
      },
      {
        id: "falha",
        nome: "Falha",
        async listar() {
          throw new Error("dados privados");
        },
      },
      {
        id: "lenta",
        nome: "Lenta",
        listar(_contexto, recebido) {
          sinal = recebido;
          return new Promise(() => {});
        },
      },
    ],
    10,
  );
  const resultado = await registro.listar(contexto);
  expect(resultado.tarefas).toHaveLength(1);
  expect(resultado.indisponiveis).toEqual(["falha", "lenta"]);
  expect(sinal?.aborted).toBe(true);
  expect(JSON.stringify(resultado)).not.toContain("dados privados");
});

it("recusa duas origens com o mesmo identificador", () => {
  const origem = {
    id: "x",
    nome: "Origem",
    async listar() {
      return [];
    },
  };
  expect(() => criarRegistroDeOrigens([origem, origem])).toThrow("Origem de tarefas repetida.");
});

it("origem na transação não é abandonada pelo prazo e uma falha comum não derruba as demais", async () => {
  const registro = criarRegistroDeOrigens(
    [
      {
        id: "clickup",
        nome: "ClickUp",
        naTransacao: true,
        async listar() {
          await new Promise((resolver) => setTimeout(resolver, 20));
          throw new Error("cópia inválida");
        },
      },
      {
        id: "outra",
        nome: "Outra",
        async listar() {
          return [{ tarefa, situacaoOriginal: "Aberta" }];
        },
      },
    ],
    5,
  );
  const resultado = await registro.listar(contexto);
  expect(resultado.indisponiveis).toEqual(["clickup"]);
  expect(resultado.tarefas).toHaveLength(1);
});
