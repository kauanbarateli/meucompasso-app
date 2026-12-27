/** Comandos, consultas e dados da conta de tarefas. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante, intervaloDoDia } from "@app/base/tempo";
import {
  CANAIS,
  type Comando,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  definirServidor,
  parteDaContaPorId,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  cancelamentoDeTarefa,
  conclusaoDeTarefa,
  edicaoDeTarefa,
  filtroDeTarefas,
  inicioDeTarefa,
  novaTarefa,
  pausaDeTarefa,
  reaberturaDeTarefa,
  restauracaoDeTarefa,
  semEntrada,
  tarefaPedida,
} from "./contrato.ts";
import {
  type AcaoDaTarefa,
  type LinhasDeHoje,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  recusaDaTarefa,
  SITUACOES,
  type Situacao,
  type Tarefa,
  type TarefaDoDia,
  transicaoDaTarefa,
} from "./dominio.ts";
import { tarefa, tarefaParaRestaurar } from "./lib/entidade.ts";
import { inventario } from "./lib/inventario.ts";
import { tarefasComPosicao, tarefasDoTitular } from "./lib/leitura.ts";
import { exportarTarefas, moverTarefa } from "./lib/quadro-servidor.ts";
import { tabelas } from "./lib/tabelas.ts";

const ESCREVER = "tarefas.escrever";
const LER = "tarefas.ler";

const criarTarefa: Comando = {
  operacao: "criar",
  acaoUtil: true,
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: novaTarefa,
  regra: recusaDaTarefa,
};

const editarTarefa: Comando = {
  operacao: "editar",
  acaoUtil: true,
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: edicaoDeTarefa,
  regra: recusaDaTarefa,
};

function mudancaDeSituacao(
  acao: AcaoDaTarefa,
  destino: Situacao,
  campos: NonNullable<Comando["campos"]>,
): ComandoComImpedimento {
  return {
    operacao: "editar",
    entidade: tarefa,
    capacidade: ESCREVER,
    campos,
    async impedimento(contexto, id) {
      const atual = await tarefa.ler(contexto, id);
      const situacao = atual?.campos.status as Situacao | undefined;
      if (!situacao || situacao === destino || transicaoDaTarefa(situacao, acao) === destino)
        return null;
      return {
        code: "situacao_invalida",
        message: "Essa mudança de situação não está disponível.",
      };
    },
  };
}
const iniciarTarefa = mudancaDeSituacao("iniciar", "in_progress", inicioDeTarefa);
const pausarTarefa = mudancaDeSituacao("pausar", "paused", pausaDeTarefa);
const cancelarTarefa = mudancaDeSituacao("cancelar", "cancelled", cancelamentoDeTarefa);
const concluirTarefa = {
  ...mudancaDeSituacao("concluir", "done", conclusaoDeTarefa),
  acaoUtil: true as const,
};
const reabrirTarefa = {
  ...mudancaDeSituacao("reabrir", "open", reaberturaDeTarefa),
  acaoUtil: true as const,
};
const restaurarTarefa: Comando = {
  operacao: "editar",
  entidade: tarefaParaRestaurar,
  capacidade: ESCREVER,
  campos: restauracaoDeTarefa,
};

const excluirTarefa: Comando = { operacao: "excluir", entidade: tarefa, capacidade: ESCREVER };

const listaDeTarefas: Consulta<{ status?: string | undefined }, Tarefa[]> = {
  capacidade: LER,
  entrada: filtroDeTarefas,
  carregar: async (contexto, { status }) => {
    let consulta = tarefasComPosicao(contexto, status === "deleted" ? "excluidas" : "visiveis");
    if (status && status !== "deleted")
      consulta = consulta.where("status", "=", status as Situacao);
    const linhas = await consulta.select("completed_at").execute();
    return linhas.map(({ position, ...linha }) => ({
      ...linha,
      ...(position && { position }),
      completed_at: linha.completed_at && instante(new Date(linha.completed_at).toISOString()),
    })) as Tarefa[];
  },
  montar: montarListaDeTarefas,
};

const tarefasDeHoje: Consulta<object, LinhasDeHoje> = {
  capacidade: LER,
  entrada: semEntrada,
  async carregar(contexto) {
    const hoje = diaCivilDe(contexto.agora, contexto.fuso);
    const { inicio } = intervaloDoDia(hoje, contexto.fuso);
    const linhas = await tarefasDoTitular(contexto)
      .select("completed_at")
      .where("status", "!=", "cancelled")
      .where((e) =>
        e.or([
          e("due_on", "=", hoje),
          e.and([
            e("due_on", "<", hoje),
            e.or([e("status", "!=", "done"), e("completed_at", ">=", inicio)]),
          ]),
        ]),
      )
      .execute();
    const tarefas = linhas.map((linha) => ({
      ...linha,
      completed_at: linha.completed_at && instante(new Date(linha.completed_at).toISOString()),
    })) as TarefaDoDia[];
    return { hoje, fuso: contexto.fuso, tarefas };
  },
  montar: montarTarefasDeHoje,
};

const tarefasDoSeuDia: Consulta<
  object,
  { agora: Contexto["agora"]; fuso: Contexto["fuso"]; tarefas: TarefaDoDia[] }
> = {
  capacidade: LER,
  entrada: semEntrada,
  async carregar(contexto) {
    const linhas = await tarefasDoTitular(contexto)
      .select("completed_at")
      .where("due_on", "is not", null)
      .where("status", "in", ["open", "in_progress", "paused"])
      .execute();
    return {
      agora: contexto.agora,
      fuso: contexto.fuso,
      tarefas: linhas.map((linha) => ({
        ...linha,
        completed_at: linha.completed_at && instante(new Date(linha.completed_at).toISOString()),
      })) as TarefaDoDia[],
    };
  },
  montar: ({ tarefas, agora, fuso }) => ({
    hoje: diaCivilDe(agora, fuso),
    fuso,
    tarefas: montarTarefasDoSeuDia(tarefas, agora, fuso),
  }),
};

const detalheDaTarefa: Consulta<{ id: string }, Tarefa | undefined> = {
  capacidade: LER,
  entrada: tarefaPedida,
  async carregar(contexto, { id }) {
    const linha = await tarefasDoTitular(contexto)
      .select("completed_at")
      .where("id", "=", id as Id)
      .executeTakeFirst();
    if (!linha) return;
    const { completed_at, ...campos } = linha;
    return {
      ...campos,
      ...(completed_at && { completed_at: instante(new Date(completed_at).toISOString()) }),
    } as Tarefa;
  },
  montar: (linha) => linha ?? null,
};

const PRAZO_DAS_EXCLUIDAS = 30;

const projetarTarefasNaCopia = (contexto: Contexto) =>
  tarefasDoTitular(contexto, "todas").select([
    "completed_at",
    "created_at",
    "changed_at",
    "changed_channel",
    "deleted_at",
  ]);

const tarefasNaCopia = parteDaContaPorId(
  "tarefas",
  (contexto) => {
    const corte = new Date(
      Date.parse(contexto.agora) - PRAZO_DAS_EXCLUIDAS * 24 * 60 * 60 * 1000,
    ).toISOString();
    return projetarTarefasNaCopia(contexto).where((e) =>
      e.or([e("deleted_at", "is", null), e("deleted_at", ">", corte)]),
    );
  },
  "id",
  {
    data: "created_at",
    leitura: {
      titulo: "Tarefas",
      arquivo: "tarefas",
      campos: {
        title: { rotulo: "Título" },
        description: { rotulo: "Descrição" },
        status: {
          rotulo: "Situação",
          codigos: SITUACOES,
          valores: {
            open: "Em aberto",
            in_progress: "Em andamento",
            paused: "Pausada",
            cancelled: "Cancelada",
            done: "Concluída",
          },
        },
        due_on: { rotulo: "Dia do prazo", formato: "dia" },
        due_time: { rotulo: "Hora do prazo" },
        created_at: { rotulo: "Criada em", formato: "instante" },
        changed_at: { rotulo: "Alterada em", formato: "instante" },
        changed_channel: {
          rotulo: "Canal da alteração",
          codigos: CANAIS,
          valores: {
            web: "Navegador",
            mac: "App do Mac",
            timbro: "Timbro",
            assistente: "Assistente",
            agente: "Agente",
            trabalho: "Trabalho em segundo plano",
          },
        },
        completed_at: { rotulo: "Concluída em", formato: "instante" },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
      },
    },
  },
);

/** Títulos de tarefas visíveis do titular. A ordem de entrada define quais entram no teto. */
export async function lerTitulosDeTarefas(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlyMap<Id, string>> {
  const unicos = new Set<Id>();
  for (const id of ids) {
    unicos.add(id);
    if (unicos.size === 500) break;
  }
  if (!unicos.size) return new Map();
  const linhas = await tarefasDoTitular(contexto)
    .clearSelect()
    .select(["id", "title"])
    .where("id", "in", [...unicos])
    .execute();
  return new Map(linhas.map(({ id, title }) => [id as Id, title]));
}

export interface ResumoDaTarefa {
  id: Id;
  version: number;
  title: string;
  status: Situacao;
  due_on: string | null;
  due_time: string | null;
}

const resumos = (contexto: Contexto) =>
  tarefasDoTitular(contexto)
    .clearSelect()
    .select([
      "id",
      "tasks.version",
      "title",
      "status",
      sql<string | null>`due_on::text`.as("due_on"),
      sql<string | null>`to_char(due_time, 'HH24:MI')`.as("due_time"),
    ]);

/**
 * Tarefas visíveis do titular, para Projetos: as pedidas ou, sem pedido, até 500 em aberto pela
 * ordem do prazo. A excluída e a de outra conta não vêm.
 */
export async function lerResumosDeTarefas(
  contexto: Contexto,
  ids?: readonly Id[],
): Promise<ResumoDaTarefa[]> {
  if (!ids) {
    const linhas = await resumos(contexto)
      .where("status", "in", ["open", "in_progress", "paused"])
      .orderBy("due_on")
      .orderBy("id")
      .limit(500)
      .execute();
    return linhas as ResumoDaTarefa[];
  }
  const lidas: ResumoDaTarefa[] = [];
  for (let inicio = 0; inicio < ids.length; inicio += 500) {
    const linhas = await resumos(contexto)
      .where("id", "in", ids.slice(inicio, inicio + 500))
      .execute();
    lidas.push(...(linhas as ResumoDaTarefa[]));
  }
  return lidas;
}

/** Identificadores de tarefas abertas do titular, para reservas em Seu dia. */
export async function lerTarefasAbertas(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlySet<Id>> {
  const abertas = new Set<Id>();
  for (let inicio = 0; inicio < ids.length; inicio += 500) {
    const lote = ids.slice(inicio, inicio + 500);
    if (!lote.length) continue;
    const linhas = await tarefasDoTitular(contexto)
      .clearSelect()
      .select("id")
      .where("id", "in", [...lote])
      .where("status", "in", ["open", "in_progress", "paused"])
      .execute();
    for (const linha of linhas) abertas.add(linha.id as Id);
  }
  return abertas;
}

export const tarefasNoServidor = definirServidor({
  id: "tarefas",
  desativacao: {
    desativavel: false,
    motivo: "Tarefas sustenta o Painel e não pode ser desativada.",
  },
  inventario,
  rotulosDeCapacidade: { [LER]: "Ler tarefas", [ESCREVER]: "Criar e alterar tarefas" },
  comandos: {
    criarTarefa,
    editarTarefa,
    iniciarTarefa,
    pausarTarefa,
    cancelarTarefa,
    concluirTarefa,
    reabrirTarefa,
    excluirTarefa,
    restaurarTarefa,
    moverTarefa,
  },
  consultas: { listaDeTarefas, detalheDaTarefa, tarefasDeHoje, tarefasDoSeuDia },
  excluidos: {
    prazoEmDias: PRAZO_DAS_EXCLUIDAS,
    async apagarAnteriores(contexto, limite) {
      const banco = tabelas(contexto);
      const antigas = banco
        .selectFrom("tasks")
        .select("id")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", limite);
      await banco
        .deleteFrom("task_positions")
        .where("owner_id", "=", contexto.titular)
        .where("task_id", "in", antigas)
        .execute();
      await banco
        .deleteFrom("tasks")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", limite)
        .execute();
    },
  },
  dadosDaConta: {
    partesAdicionais: [tarefasNaCopia],
    leitura: {
      posicoes: {
        titulo: "Ordem do Quadro",
        arquivo: "ordem-do-quadro",
        campos: {
          task_id: { rotulo: "Tarefa" },
          order: { rotulo: "Posição na coluna" },
        },
      },
    },
    async exportar(contexto) {
      const { posicoes = [] } = await exportarTarefas(contexto);
      return { posicoes };
    },
    async excluir(contexto) {
      const banco = tabelas(contexto);
      await banco.deleteFrom("task_positions").where("owner_id", "=", contexto.titular).execute();
      await banco.deleteFrom("tasks").where("owner_id", "=", contexto.titular).execute();
    },
  },
});
