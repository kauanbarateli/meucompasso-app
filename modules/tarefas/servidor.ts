/** Comandos, consultas e dados da conta de tarefas. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante, intervaloDoDia } from "@app/base/tempo";
import { type Comando, type Consulta, definirServidor } from "@app/servidor/modulo";
import {
  conclusaoDeTarefa,
  edicaoDeTarefa,
  novaTarefa,
  reaberturaDeTarefa,
  semEntrada,
  tarefaPedida,
} from "./contrato.ts";
import {
  type LinhasDeHoje,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  recusaDaTarefa,
  type Tarefa,
  type TarefaDoDia,
} from "./dominio.ts";
import { tarefa } from "./lib/entidade.ts";
import { inventario } from "./lib/inventario.ts";
import { tarefasDoTitular } from "./lib/leitura.ts";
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

const concluirTarefa: Comando = {
  operacao: "editar",
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: conclusaoDeTarefa,
};

const reabrirTarefa: Comando = {
  operacao: "editar",
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: reaberturaDeTarefa,
};

const excluirTarefa: Comando = { operacao: "excluir", entidade: tarefa, capacidade: ESCREVER };

const listaDeTarefas: Consulta<object, Tarefa[]> = {
  capacidade: LER,
  entrada: semEntrada,
  carregar: async (contexto) => (await tarefasDoTitular(contexto).execute()) as Tarefa[],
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
      .where((e) =>
        e.or([
          e("due_on", "=", hoje),
          e.and([
            e("due_on", "<", hoje),
            e.or([e("status", "=", "open"), e("completed_at", ">=", inicio)]),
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
  carregar: async (contexto, { id }) =>
    (await tarefasDoTitular(contexto)
      .where("id", "=", id as Id)
      .executeTakeFirst()) as Tarefa | undefined,
  montar: (linha) => linha ?? null,
};

export const tarefasNoServidor = definirServidor({
  id: "tarefas",
  inventario,
  comandos: { criarTarefa, editarTarefa, concluirTarefa, reabrirTarefa, excluirTarefa },
  consultas: { listaDeTarefas, detalheDaTarefa, tarefasDeHoje },
  dadosDaConta: {
    async exportar(contexto) {
      return { tarefas: await tarefasDoTitular(contexto).orderBy("id").execute() };
    },
    async excluir(contexto) {
      await tabelas(contexto)
        .deleteFrom("tasks")
        .where("owner_id", "=", contexto.titular)
        .execute();
    },
  },
});
