/** Consultas de tarefas sobre a cópia do titular, com a mesma montagem do servidor. */
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, type Fuso, type Instante, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { filtroDeTarefas } from "./contrato.ts";
import {
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  type TarefaDoDia,
} from "./dominio.ts";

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

/** Operações da fila local; editar preserva correções de um envio sem resposta. */
export const catalogoLocalDeTarefas: Catalogo = {
  criarTarefa: { type: "tarefa", acao: "criar", campos: ["title", "description", "due_on"] },
  editarTarefa: { type: "tarefa", acao: "editar", acompanha: { due_time: ["due_on"] } },
  concluirTarefa: { type: "tarefa", acao: "editar" },
  reabrirTarefa: { type: "tarefa", acao: "editar" },
};

/** A versão interna de uma tarefa recém-gravada é zero até o primeiro recibo. */
export function leituraDasTarefasDoMotor(visao: Visao): LeituraLocalDeTarefas {
  const tarefas = visao.registros.flatMap(({ entity_id, type, version, fields }) => {
    if (type !== "tarefa" || typeof fields.title !== "string") return [];
    const ultima = visao.pendencias.findLast(
      (pendencia) =>
        pendencia.entityId === entity_id &&
        (pendencia.command === "concluirTarefa" || pendencia.command === "reabrirTarefa"),
    );
    const status = fields.status ?? "open";
    if (
      status !== "open" &&
      status !== "done" &&
      status !== "in_progress" &&
      status !== "paused" &&
      status !== "cancelled"
    )
      return [];
    const conclusao =
      status === "done" && ultima?.command === "concluirTarefa"
        ? ultima.criadaEm
        : fields.completed_at;
    const tarefa: TarefaDoDia = {
      id: identificador(entity_id),
      version: Math.max(1, version),
      title: fields.title,
      description: String(fields.description ?? ""),
      due_on: typeof fields.due_on === "string" ? diaCivil(fields.due_on) : null,
      due_time: typeof fields.due_time === "string" ? fields.due_time : null,
      completed_at: status === "done" && typeof conclusao === "string" ? instante(conclusao) : null,
      status,
    };
    return [tarefa];
  });
  return {
    listar: async () => tarefas,
    procurar: async (id) => tarefas.find((tarefa) => tarefa.id === id) ?? null,
  };
}

export async function tarefasDoSeuDia(
  leitura: LeituraLocalDeTarefas,
  { agora, fuso }: { agora: Instante; fuso: Fuso },
) {
  return {
    hoje: diaCivilDe(agora, fuso),
    fuso,
    tarefas: montarTarefasDoSeuDia(
      (await leitura.listar()).filter((tarefa) => !tarefa.deleted_at).map(linhaDaConsulta),
      agora,
      fuso,
    ),
  };
}
