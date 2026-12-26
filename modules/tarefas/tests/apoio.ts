import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { tarefasNoServidor } from "../servidor.ts";

export const abrirTarefas = () =>
  abrirAmbiente({ modulos: [contaNoServidor, tarefasNoServidor], conta: contaNoServidor });

/** Quem cria manda todos os campos, como a tela. Os que vierem substituem. */
export function criacao(campos: Record<string, unknown> = {}) {
  const todos = { title: "Tarefa sintética", description: "", due_on: null, ...campos };
  return Object.fromEntries(Object.entries(todos).map(([campo, next]) => [campo, { next }]));
}

/** Cria uma tarefa e devolve o identificador dela. */
export async function criar(ambiente: Ambiente, pessoa: Pessoa, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando("criarTarefa", { entity_id: id, changes: criacao(campos) });
  if (resposta.corpo.receipt?.result !== "applied") {
    throw new Error(`Tarefa sintética não criada: ${JSON.stringify(resposta.corpo)}`);
  }
  return id;
}
