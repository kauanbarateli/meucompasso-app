import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { campoDoDia } from "../contrato.ts";
import { habitosNoServidor } from "../servidor.ts";

export const abrirHabitos = () =>
  abrirAmbiente({ modulos: [contaNoServidor, habitosNoServidor], conta: contaNoServidor });

/** Quem cria manda todos os campos, como a tela. Os que vierem substituem. */
export function criacao(campos: Record<string, unknown> = {}) {
  const todos = { name: "Hábito sintético", weekly_target: 3, icon: "target", ...campos };
  return Object.fromEntries(Object.entries(todos).map(([campo, next]) => [campo, { next }]));
}

/** Cria um hábito e devolve o identificador dele. */
export async function criar(
  ambiente: Ambiente,
  pessoa: Pessoa,
  campos: Record<string, unknown> = {},
) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando("criarHabito", { entity_id: id, changes: criacao(campos) });
  if (resposta.corpo.receipt?.result !== "applied") {
    throw new Error(`Hábito sintético não criado: ${JSON.stringify(resposta.corpo)}`);
  }
  return id;
}

/** A tela manda o que via: marcar parte de "não marcado", desmarcar parte de "marcado". */
export const marca = (dia: string, marcar: boolean) => ({
  entity_id: "",
  observed_version: 1,
  changes: { [campoDoDia(dia)]: { seen: !marcar, next: marcar } },
});

export const marcar = (pessoa: Pessoa, id: string, dia: string) =>
  pessoa.comando("marcarDia", { ...marca(dia, true), entity_id: id });

export const desmarcar = (pessoa: Pessoa, id: string, dia: string) =>
  pessoa.comando("desmarcarDia", { ...marca(dia, false), entity_id: id });
