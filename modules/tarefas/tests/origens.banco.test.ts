import { identificador } from "@app/base/identificadores";
import { diaCivil } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { criarTarefasNoServidor, type OrigemDeTarefas } from "../servidor.ts";
import { criar } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
let titular: string;
const externa = {
  id: identificador("01000000-0000-7000-8000-000000000008"),
  title: "Externa sintética",
  description: "",
  due_on: diaCivil("2026-03-16"),
  status: "open" as const,
  version: 1,
  completed_at: null,
};
const origens: OrigemDeTarefas[] = [
  {
    id: "externa",
    nome: "Origem de teste",
    async listar(contexto) {
      return contexto.titular === titular ? [{ tarefa: externa, situacaoOriginal: "Aberta" }] : [];
    },
  },
  {
    id: "falha",
    nome: "Origem indisponível",
    async listar() {
      throw new Error("não revelar");
    },
  },
];
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, criarTarefasNoServidor(origens)],
    conta: contaNoServidor,
  });
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
  titular = pessoa.titular;
  await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
});
afterAll(() => ambiente?.fechar());

it("inclui origem registrada na lista e no painel sem perder a tarefa própria", async () => {
  await criar(ambiente, pessoa, { title: "Própria sintética", due_on: "2026-03-16" });
  const lista = await pessoa.consulta("listaDeTarefas");
  expect(lista.status).toBe(200);
  expect(lista.corpo.data.tarefas).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: "Própria sintética" }),
      expect.objectContaining({
        title: "Externa sintética",
        source: { id: "externa", name: "Origem de teste", original_status: "Aberta" },
      }),
    ]),
  );
  expect(lista.corpo.data.sources).toEqual(
    expect.arrayContaining([{ id: "externa", name: "Origem de teste" }]),
  );
  const hoje = await pessoa.consulta("tarefasDeHoje");
  expect(hoje.status).toBe(200);
  expect(hoje.corpo.data.tarefas).toEqual(
    expect.arrayContaining([expect.objectContaining({ title: "Externa sintética" })]),
  );
});

it("a projeção de outra conta não aparece", async () => {
  const outra = await ambiente.pessoa();
  await aceitar(ambiente.banco, outra.titular, { privacidade: 1, termos: 1 });
  const lista = await outra.consulta("listaDeTarefas");
  expect(lista.corpo.data.tarefas).toEqual([]);
});
