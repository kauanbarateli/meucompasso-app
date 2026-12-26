/** Regras puras de tarefas: o que se recusa e o que a lista e o bloco de hoje mostram. */
import type { Id } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  somarDias,
} from "@app/base/tempo";

export type Situacao = "open" | "done";

export interface Tarefa {
  id: Id;
  version: number;
  title: string;
  description: string;
  due_on: DiaCivil | null;
  status: Situacao;
}

export interface ListaDeTarefas {
  tarefas: Tarefa[];
}

/** A linha que o bloco de hoje lê: a data da conclusão decide quem continua nele. */
export interface TarefaDoDia extends Tarefa {
  completed_at: Instante | null;
}

export interface TarefaDeHoje extends TarefaDoDia {
  atrasada: boolean;
}

export interface LinhasDeHoje {
  /** O dia da conta no momento em que as linhas foram lidas. */
  hoje: DiaCivil;
  /** Vai junto para a tela calcular o dia na hora de salvar, mesmo aberta depois da meia-noite. */
  fuso: Fuso;
  tarefas: readonly TarefaDoDia[];
}

export interface TarefasDeHoje {
  hoje: DiaCivil;
  fuso: Fuso;
  /** As de antes de hoje, em aberto ou concluídas hoje, e depois as de hoje. */
  tarefas: TarefaDeHoje[];
  abertas: number;
  /** As de hoje já concluídas e as atrasadas concluídas hoje. */
  concluidas: number;
}

export type EscolhaDePrazo = "hoje" | "amanha" | "sem_data";

export function prazoDaEscolha(escolha: EscolhaDePrazo, hoje: DiaCivil): DiaCivil | null {
  if (escolha === "sem_data") return null;
  return escolha === "hoje" ? hoje : somarDias(hoje, 1);
}

/** Recebe só os campos que o comando traz. O motivo nunca repete o que a pessoa escreveu. */
export function recusaDaTarefa(campos: {
  title?: string;
  description?: string;
  due_on?: string | null;
}): string | null {
  if (campos.title !== undefined && !campos.title.trim()) {
    return "O título não pode ficar em branco.";
  }
  if (campos.due_on) {
    try {
      diaCivil(campos.due_on);
    } catch {
      return "Essa data não existe.";
    }
  }
  return null;
}

/** Por prazo, sem prazo no fim. O identificador nasce em ordem de criação e desempata. */
export function montarListaDeTarefas(linhas: readonly Tarefa[]): ListaDeTarefas {
  const chave = (tarefa: Tarefa) => `${tarefa.due_on ?? "9999-99-99"} ${tarefa.id}`;
  return { tarefas: [...linhas].sort((a, b) => (chave(a) < chave(b) ? -1 : 1)) };
}

/**
 * A ordem não depende da situação: concluir e reabrir não tiram o item do lugar. A atrasada
 * concluída fica até o dia virar no fuso da conta.
 */
export function montarTarefasDeHoje({ hoje, fuso, tarefas }: LinhasDeHoje): TarefasDeHoje {
  const doBloco = tarefas.flatMap((tarefa) => {
    const deAntes = tarefa.due_on !== null && tarefa.due_on < hoje;
    const atrasada = deAntes && tarefa.status === "open";
    const feitaHoje =
      deAntes && tarefa.completed_at !== null && diaCivilDe(tarefa.completed_at, fuso) === hoje;
    return atrasada || feitaHoje || tarefa.due_on === hoje ? [{ ...tarefa, atrasada }] : [];
  });
  const abertas = doBloco.filter((tarefa) => tarefa.status === "open").length;
  return {
    hoje,
    fuso,
    // O prazo das de antes é anterior a hoje, então a ordem por prazo já as põe na frente.
    tarefas: montarListaDeTarefas(doBloco).tarefas as TarefaDeHoje[],
    abertas,
    concluidas: doBloco.length - abertas,
  };
}
