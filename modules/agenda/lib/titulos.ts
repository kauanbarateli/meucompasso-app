import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { lerTitulosDeTarefas } from "@app/tarefas/servidor";
import { type Evento, intervaloDoHorario, LIMITE_DA_SEMANA } from "../dominio.ts";
import {
  type compromissosNaJanela,
  definicaoNormalizada,
  eReserva,
  reservaDoTitular,
} from "./persistencia.ts";

type CompromissoDaJanela = Awaited<ReturnType<typeof compromissosNaJanela>>[number];

export const podeLerTitulos = (contexto: Contexto) =>
  contexto.temCapacidade?.("tarefas.ler") === true;

export async function preencherTitulos(
  contexto: Contexto,
  linhas: CompromissoDaJanela[],
): Promise<Evento[]> {
  const ids = [
    ...new Set(
      linhas.flatMap(({ definition }) => (eReserva(definition) ? [definition.task_id] : [])),
    ),
  ];
  const titulos = new Map<Id, string>();
  for (let i = 0; i < ids.length; i += LIMITE_DA_SEMANA) {
    const lote = await lerTitulosDeTarefas(contexto, ids.slice(i, i + LIMITE_DA_SEMANA));
    for (const [id, titulo] of lote) titulos.set(id, titulo);
  }
  const mostrarTitulos = podeLerTitulos(contexto);
  return linhas.flatMap<Evento>(({ id, definition }) => {
    if (!eReserva(definition)) return [{ id, ...definicaoNormalizada(definition) }];
    const title = titulos.get(definition.task_id);
    if (title === undefined) return [];
    return [
      {
        id,
        ...definition,
        title: mostrarTitulos ? title : "",
        category: "work",
        recurrence: null,
        exceptions: [],
      },
    ];
  });
}

export async function detalheDaReserva(contexto: Contexto, id: Id) {
  const linha = await reservaDoTitular(contexto, id);
  if (!linha) return null;
  const title = (await lerTitulosDeTarefas(contexto, [linha.definition.task_id])).get(
    linha.definition.task_id,
  );
  if (title === undefined) return null;
  if (!podeLerTitulos(contexto)) {
    return { busy: true as const, ...intervaloDoHorario(linha.definition.schedule, contexto.fuso) };
  }
  return { id, version: linha.version, ...linha.definition, title };
}
