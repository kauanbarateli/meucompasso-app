/** Consultas de tarefas sobre a cópia do titular, com a mesma montagem do servidor. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, type Fuso, type Instante } from "@app/base/tempo";
import { filtroDeTarefas } from "./contrato.ts";
import { montarListaDeTarefas, montarTarefasDeHoje, type TarefaDoDia } from "./dominio.ts";

/** Leitura já aberta na cópia do titular. O armazém entrega as linhas decifradas. */
export interface LeituraLocalDeTarefas {
  listar(): Promise<readonly TarefaDoDia[]>;
  procurar(id: Id): Promise<TarefaDoDia | null>;
}

export class TarefasExcluidasPrecisamDeInternet extends Error {
  constructor() {
    super("As tarefas excluídas precisam de internet.");
    this.name = "TarefasExcluidasPrecisamDeInternet";
  }
}

function linhaDaConsulta({
  id,
  version,
  title,
  description,
  due_on,
  due_time,
  status,
  completed_at,
}: TarefaDoDia): TarefaDoDia {
  return {
    id,
    version,
    title,
    description,
    due_on,
    due_time: due_time ?? null,
    status,
    completed_at,
  };
}

export async function listaDeTarefas(
  leitura: LeituraLocalDeTarefas,
  filtro: ReturnType<typeof filtroDeTarefas.parse> = {},
) {
  const { status } = filtroDeTarefas.parse(filtro);
  // A exclusão chega como remoção da cópia, então só o serviço tem a lista de excluídas.
  if (status === "deleted") throw new TarefasExcluidasPrecisamDeInternet();
  const tarefas = (await leitura.listar()).filter(
    (tarefa) => !tarefa.deleted_at && (status === undefined || tarefa.status === status),
  );
  return montarListaDeTarefas(tarefas.map(linhaDaConsulta));
}

export async function tarefasDeHoje(
  leitura: LeituraLocalDeTarefas,
  { agora, fuso }: { agora: Instante; fuso: Fuso },
) {
  const tarefas = (await leitura.listar()).filter((tarefa) => !tarefa.deleted_at);
  return montarTarefasDeHoje({
    hoje: diaCivilDe(agora, fuso),
    fuso,
    tarefas: tarefas.map(linhaDaConsulta),
  });
}

export async function detalheDaTarefa(leitura: LeituraLocalDeTarefas, { id }: { id: Id }) {
  const tarefa = await leitura.procurar(id);
  if (!tarefa || tarefa.deleted_at) return null;
  const { completed_at, ...campos } = linhaDaConsulta(tarefa);
  return { ...campos, ...(completed_at && { completed_at }) };
}
