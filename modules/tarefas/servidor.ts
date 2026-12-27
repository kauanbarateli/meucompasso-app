/** Comandos, consultas e dados da conta de tarefas. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante, intervaloDoDia } from "@app/base/tempo";
import {
  type Comando,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  definirServidor,
} from "@app/servidor/modulo";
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
  recusaDaTarefa,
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
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: novaTarefa,
  regra: recusaDaTarefa,
};

const editarTarefa: Comando = {
  operacao: "editar",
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
const concluirTarefa = mudancaDeSituacao("concluir", "done", conclusaoDeTarefa);
const reabrirTarefa = mudancaDeSituacao("reabrir", "open", reaberturaDeTarefa);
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

export const tarefasNoServidor = definirServidor({
  id: "tarefas",
  inventario,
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
  consultas: { listaDeTarefas, detalheDaTarefa, tarefasDeHoje },
  excluidos: {
    prazoEmDias: 30,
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
    exportar: exportarTarefas,
    async excluir(contexto) {
      const banco = tabelas(contexto);
      await banco.deleteFrom("task_positions").where("owner_id", "=", contexto.titular).execute();
      await banco.deleteFrom("tasks").where("owner_id", "=", contexto.titular).execute();
    },
  },
});
