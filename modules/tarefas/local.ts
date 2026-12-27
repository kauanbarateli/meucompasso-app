/** Consultas de tarefas sobre a cópia do titular, com a mesma montagem do servidor. */
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, type Fuso, type Instante, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { filtroDeTarefas, movimentoDaTarefa } from "./contrato.ts";
import {
  colunaDoQuadro,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  planejarOrdemNoQuadro,
  SITUACOES,
  type Situacao,
  situacaoDoMovimento,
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
  return montarListaDeTarefas(
    tarefas.map((tarefa) => ({
      ...linhaDaConsulta(tarefa),
      ...(tarefa.position ? { position: tarefa.position } : {}),
    })),
  );
}

/** `paradas` são as tarefas com mudança parada neste Mac. */
export async function tarefasDeHoje(
  leitura: LeituraLocalDeTarefas,
  { agora, fuso, paradas }: { agora: Instante; fuso: Fuso; paradas?: Set<string> },
) {
  const tarefas = (await leitura.listar())
    .filter((tarefa) => !tarefa.deleted_at)
    .map(linhaDaConsulta);
  const hoje = diaCivilDe(agora, fuso);
  const bloco = montarTarefasDeHoje({ hoje, fuso, tarefas });
  // A conclusão parada não vale no serviço, onde a tarefa segue atrasada: ela não sai do bloco.
  const presas = tarefas.filter(
    ({ id, status, due_on }) =>
      paradas?.has(id) &&
      status === "done" &&
      due_on &&
      due_on < hoje &&
      !bloco.tarefas.some((tarefa) => tarefa.id === id),
  );
  if (!presas.length) return bloco;
  return {
    ...bloco,
    tarefas: montarListaDeTarefas([
      ...presas.map((tarefa) => ({ ...tarefa, atrasada: false })),
      ...bloco.tarefas,
    ]).tarefas,
    concluidas: bloco.concluidas + presas.length,
  };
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
  editarTarefa: {
    type: "tarefa",
    acao: "editar",
    acompanha: { due_time: ["due_on"] },
    limpaAoNulo: { due_on: ["due_time"] },
  },
  iniciarTarefa: { type: "tarefa", acao: "editar" },
  pausarTarefa: { type: "tarefa", acao: "editar" },
  cancelarTarefa: { type: "tarefa", acao: "editar" },
  excluirTarefa: { type: "tarefa", acao: "excluir" },
  moverTarefa: {
    type: "tarefa",
    acao: "editar",
    camposAfetados: ["status"],
    camposEfemeros: ["board_move"],
    aoRefazer: {
      campo: "board_move",
      ajustar(campos, alteracoes) {
        const pedido = movimentoDaTarefa.safeParse({ board_move: alteracoes.board_move?.next });
        const status = campos.status;
        if (
          !pedido.success ||
          (status !== "open" &&
            status !== "in_progress" &&
            status !== "paused" &&
            status !== "done")
        )
          return alteracoes;
        const origem = colunaDoQuadro(status);
        if (!origem) return alteracoes;
        return {
          ...alteracoes,
          board_move: { seen: null, next: { ...pedido.data.board_move, source_column: origem } },
        };
      },
    },
    projetarEfeitos(campos, alteracoes) {
      const pedido = movimentoDaTarefa.safeParse({ board_move: alteracoes.board_move?.next });
      const status = campos.status;
      if (
        !pedido.success ||
        (status !== "open" &&
          status !== "in_progress" &&
          status !== "paused" &&
          status !== "done" &&
          status !== "cancelled")
      )
        return campos;
      const { source_column, column } = pedido.data.board_move;
      const proximo = source_column === column ? status : situacaoDoMovimento(status, column);
      return proximo ? { ...campos, status: proximo } : campos;
    },
  },
  concluirTarefa: { type: "tarefa", acao: "editar" },
  reabrirTarefa: { type: "tarefa", acao: "editar" },
};

/** A versão interna de uma tarefa recém-gravada é zero até o primeiro recibo. */
export function leituraDasTarefasDoMotor(visao: Visao): LeituraLocalDeTarefas {
  let tarefas = visao.registros.flatMap(({ entity_id, type, version, fields }) => {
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
      ...(typeof fields.position === "string" ? { position: fields.position } : {}),
      completed_at: status === "done" && typeof conclusao === "string" ? instante(conclusao) : null,
      status,
    };
    return [tarefa];
  });
  // A cópia do motor já sobrepõe situações, mas não conhece as regras do Quadro. Recua as
  // situações pendentes e reaplica ações e movimentos na ordem em que a pessoa os fez.
  const pendentes = visao.pendencias.filter((pendencia) => {
    if (
      pendencia.estado === "rascunho" ||
      !Object.hasOwn(catalogoLocalDeTarefas, pendencia.command)
    )
      return false;
    const registro = visao.registros.find(
      (item) => item.type === "tarefa" && item.entity_id === pendencia.entityId,
    );
    return !(
      pendencia.estado === "recebido" &&
      pendencia.recibo?.version &&
      registro &&
      registro.version >= pendencia.recibo.version
    );
  });
  const situacao = (valor: unknown): Situacao | null =>
    (SITUACOES as readonly unknown[]).includes(valor) ? (valor as Situacao) : null;
  for (const pendencia of [...pendentes].reverse()) {
    const anterior = situacao(pendencia.changes.status?.seen);
    if (anterior)
      tarefas = tarefas.map((tarefa) =>
        tarefa.id === pendencia.entityId ? { ...tarefa, status: anterior } : tarefa,
      );
  }
  for (const pendencia of pendentes) {
    const proxima = situacao(pendencia.changes.status?.next);
    if (proxima) {
      tarefas = tarefas.map((tarefa) =>
        tarefa.id === pendencia.entityId
          ? {
              ...tarefa,
              status: proxima,
              completed_at: proxima === "done" ? instante(pendencia.criadaEm) : null,
            }
          : tarefa,
      );
    }
    if (pendencia.command !== "moverTarefa") continue;
    const pedido = movimentoDaTarefa.safeParse({ board_move: pendencia.changes.board_move?.next });
    const tarefa = tarefas.find((item) => item.id === pendencia.entityId);
    if (!pedido.success || !tarefa) continue;
    const { source_column, column, before_id } = pedido.data.board_move;
    const status =
      source_column === column ? tarefa.status : situacaoDoMovimento(tarefa.status, column);
    if (!status) continue;
    const destino = source_column === column ? (colunaDoQuadro(tarefa.status) ?? column) : column;
    const plano = new Map(
      planejarOrdemNoQuadro(tarefas, tarefa.id, {
        coluna: destino,
        antesDe: before_id ? identificador(before_id) : null,
      }).map(({ id, position }) => [id, position]),
    );
    tarefas = tarefas.map((item) => {
      const position = plano.get(item.id);
      return {
        ...item,
        ...(position && { position }),
        ...(item.id === tarefa.id
          ? {
              status,
              completed_at:
                status === "done" ? (item.completed_at ?? instante(pendencia.criadaEm)) : null,
            }
          : {}),
      };
    });
  }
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
