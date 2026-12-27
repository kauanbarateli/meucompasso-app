/** Liga quem tem prazo aos Avisos, pelas portas de cada módulo. Regra não mora aqui. */
import type { FonteDeAvisos } from "@app/avisos/servidor";
import { diaCivil } from "@app/base/tempo";
import { tarefasNoServidor } from "@app/tarefas/servidor";

const { entidade } = tarefasNoServidor.comandos.editarTarefa;
const { listaDeTarefas } = tarefasNoServidor.consultas;

const tarefas: FonteDeAvisos = {
  tipo: "tarefa",
  rotulo: "Tarefas",
  capacidade: "tarefas.ler",
  async ler(contexto, id) {
    const registro = await entidade.ler(contexto, id);
    if (!registro) return null;
    const { due_on, due_time, status } = registro.campos as {
      due_on: string | null;
      due_time: string | null;
      status: string;
    };
    return {
      prazo: due_on ? diaCivil(due_on) : null,
      hora: due_time,
      // Concluída, cancelada ou pausada não avisa.
      ativo: status === "open" || status === "in_progress",
      mudadoEm: registro.alteradoEm,
    };
  },
  async titulos(contexto, ids) {
    const pedidos = new Set<string>(ids);
    const linhas = await listaDeTarefas.carregar(contexto, {});
    return new Map(linhas.filter(({ id }) => pedidos.has(id)).map(({ id, title }) => [id, title]));
  },
};

export const FONTES_DE_AVISOS: readonly FonteDeAvisos[] = [tarefas];
