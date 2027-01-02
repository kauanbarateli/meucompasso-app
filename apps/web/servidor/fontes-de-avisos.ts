/** Liga quem tem prazo aos Avisos, pelas portas de cada módulo. Regra não mora aqui. */
import { AVISO_DA_REGRA, propostasParaAvisos, regrasParaAvisos } from "@app/assistente/servidor";
import type { FonteDeAvisos } from "@app/avisos/servidor";
import { diaCivil } from "@app/base/tempo";
import { contasParaAvisos } from "@app/financas/servidor";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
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

/** A hora do aviso é um campo da própria conta a pagar. */
const contas: FonteDeAvisos = {
  tipo: "contaapagar",
  rotulo: "Contas a pagar",
  capacidade: "financas.ler",
  async ler(contexto, id) {
    const conta = await contasParaAvisos.ler(contexto, id);
    return (
      conta && {
        prazo: conta.vencimento,
        hora: conta.horaDoAviso,
        // Finanças desativadas pela pessoa não avisam, como a conta paga ou pausada.
        ativo: conta.ativa && !(await desativadoPelaPessoa(contexto, "financas")),
        mudadoEm: conta.mudadaEm,
      }
    );
  },
  async escolha(contexto, id) {
    const conta = await contasParaAvisos.ler(contexto, id);
    return (
      conta && {
        antecedencia: conta.horaDoAviso ? "na_hora" : null,
        hora: conta.horaDoAviso,
        definidaEm: conta.mudadaEm,
      }
    );
  },
  itensComAviso: contasParaAvisos.comAviso,
  titulos: contasParaAvisos.nomes,
  valoresAVista: contasParaAvisos.valoresAVista,
};

/** A proposta do assistente ou de um agente avisa na hora, enquanto espera a confirmação. */
const propostas: FonteDeAvisos = {
  tipo: "propostadoassistente",
  rotulo: "Confirmações pendentes",
  capacidade: "assistente.ler",
  ler: propostasParaAvisos.ler,
  async escolha(contexto, id) {
    const item = await propostasParaAvisos.ler(contexto, id);
    return item && { antecedencia: "na_hora", hora: item.hora, definidaEm: item.propostaEm };
  },
  titulos: propostasParaAvisos.titulos,
};

/** A regra pessoal avisa quando suspende, pausa ou deixa de criar. */
const regras: FonteDeAvisos = {
  tipo: AVISO_DA_REGRA,
  rotulo: "Regras pessoais",
  capacidade: "assistente.ler",
  ler: regrasParaAvisos.ler,
  async escolha(contexto, id) {
    const item = await regrasParaAvisos.ler(contexto, id);
    return item?.hora ? { antecedencia: "na_hora", hora: item.hora, definidaEm: item.desde } : null;
  },
  titulos: regrasParaAvisos.titulos,
};

export const FONTES_DE_AVISOS: readonly FonteDeAvisos[] = [tarefas, contas, propostas, regras];
