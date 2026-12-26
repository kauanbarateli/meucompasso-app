/**
 * O segundo adaptador da porta de dados, só para teste. Guarda tudo na aba, monta o bloco
 * pela mesma regra do serviço e deixa o roteiro programar falhas.
 */

import type { Relogio } from "@app/base/relogio";
import { diaCivilDe, type Fuso, somarDias } from "@app/base/tempo";
import { FalhaDeDados, type Operacao, type PortaDeDados, type Recibo } from "@app/cliente/dados";
import { montarTarefasDeHoje, type TarefaDoDia } from "@app/tarefas/dominio";

interface Estado {
  fuso: Fuso;
  tarefas: TarefaDoDia[];
  recibos: Record<string, { conteudo: string; recibo: Recibo }>;
}

export interface Controle {
  /** Quantos envios são aplicados sem a resposta chegar. */
  perderRespostas: number;
  /** O próximo envio fica no ar até alguém chamar `soltar`. */
  segurar: boolean;
  soltar(fim?: "sem_chegar" | "sem_resposta"): void;
  derrubarConsultas: boolean;
  semSessaoDeProva: boolean;
  tarefasInvalidas: string | null;
  atrasoDasConsultas: number;
  /** Responde as perguntas por uma tarefa que ficaram esperando. */
  responderPerguntas(): void;
  /** Quantas leituras o serviço recebeu nesta página. */
  consultas: number;
  consultasPorNome: Record<string, number>;
  tarefaDeOntem(titulo: string): void;
}

declare global {
  interface Window {
    memoria: Controle;
  }
}

const CHAVE = "roteiro";
const SEM_RESPOSTA = "Sem resposta. Confira a conexão e tente de novo.";

export function criarDadosEmMemoria(fusoPedido: Fuso | null, relogio: Relogio) {
  const tarefasInvalidas = new URLSearchParams(location.search).get("tarefasInvalidas");
  const guardado = sessionStorage.getItem(CHAVE);
  const estado: Estado = guardado
    ? JSON.parse(guardado)
    : { fuso: fusoPedido ?? "America/Sao_Paulo", tarefas: [], recibos: {} };
  const guardar = () => sessionStorage.setItem(CHAVE, JSON.stringify(estado));
  guardar();
  const hoje = () => diaCivilDe(relogio.agora(), estado.fuso);

  /** Ligado antes de recarregar: a pergunta por uma tarefa espera ser respondida. */
  let segurarPergunta = sessionStorage.getItem("segurar_pergunta") === "sim";
  const perguntas: (() => void)[] = [];

  const controle: Controle = {
    responderPerguntas() {
      segurarPergunta = false;
      sessionStorage.removeItem("segurar_pergunta");
      for (const responder of perguntas.splice(0)) responder();
    },
    perderRespostas: 0,
    segurar: false,
    soltar() {},
    consultas: 0,
    consultasPorNome: {},
    derrubarConsultas: sessionStorage.getItem("derrubar") === "sim",
    semSessaoDeProva: false,
    tarefasInvalidas,
    atrasoDasConsultas: Number(sessionStorage.getItem("atraso") ?? 0),
    tarefaDeOntem(title) {
      estado.tarefas.push({
        id: crypto.randomUUID() as TarefaDoDia["id"],
        version: 1,
        title,
        description: "",
        due_on: somarDias(hoje(), -1),
        status: "open",
        completed_at: null,
      });
      guardar();
    },
  };

  function aplicar({ command, entity_id, observed_version, changes }: Operacao) {
    const atual = estado.tarefas.find((tarefa) => tarefa.id === entity_id);
    const novos = Object.fromEntries(
      Object.entries(changes).map(([campo, { next }]) => [campo, next]),
    );
    if (command === "criarTarefa") {
      if (atual) return null;
      const criada = {
        ...novos,
        id: entity_id,
        version: 1,
        status: "open",
        completed_at: null,
      } as TarefaDoDia;
      estado.tarefas.push(criada);
      return criada.version;
    }
    if (!atual || observed_version === null) return null;
    const mudou = Object.entries(changes).some(
      ([campo, { seen, next }]) =>
        atual[campo as keyof TarefaDoDia] !== seen && atual[campo as keyof TarefaDoDia] !== next,
    );
    if (mudou) return null;
    Object.assign(atual, novos, { version: atual.version + 1 });
    if (novos.status) atual.completed_at = novos.status === "done" ? relogio.agora() : null;
    return atual.version;
  }

  const porta: PortaDeDados = {
    conta: "memoria",
    async consultar(nome, parametros) {
      controle.consultas++;
      controle.consultasPorNome[nome] = (controle.consultasPorNome[nome] ?? 0) + 1;
      await new Promise((pronto) => setTimeout(pronto, controle.atrasoDasConsultas));
      if (nome === "exemploOutra") return { pronto: true };
      if (nome === "exemploExpiracao") {
        if (controle.semSessaoDeProva) throw new FalhaDeDados("sem_sessao", "Entre de novo.");
        return { pronto: true };
      }
      if (nome === "detalheDaTarefa" && segurarPergunta) {
        await new Promise<void>((pronto) => perguntas.push(pronto));
      }
      if (controle.derrubarConsultas) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      if (nome === "detalheDaTarefa") {
        const tarefa = estado.tarefas.find(({ id }) => id === parametros?.id);
        if (tarefa) return tarefa;
      }
      if (nome !== "tarefasDeHoje") throw new FalhaDeDados("nao_encontrado", "Sem consulta.");
      if (controle.tarefasInvalidas === "vazia") return {};
      const resposta = montarTarefasDeHoje({
        hoje: hoje(),
        fuso: estado.fuso,
        tarefas: estado.tarefas,
      });
      return controle.tarefasInvalidas === "fuso"
        ? { ...resposta, fuso: "Fuso/Desconhecido" }
        : resposta;
    },
    async enviar(operacao) {
      if (controle.segurar) {
        controle.segurar = false;
        const fim = await new Promise<"sem_chegar" | "sem_resposta" | undefined>((pronto) => {
          controle.soltar = pronto;
        });
        if (fim === "sem_chegar") throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
        if (fim === "sem_resposta") controle.perderRespostas++;
      }
      const conteudo = JSON.stringify(operacao);
      let feito = estado.recibos[operacao.operation_id];
      if (feito && feito.conteudo !== conteudo) {
        throw new FalhaDeDados("conflito_de_recibo", "Operação repetida com outro conteúdo.");
      }
      if (!feito) {
        const version = aplicar(operacao);
        feito = {
          conteudo,
          recibo: {
            operation_id: operacao.operation_id,
            entity_id: operacao.entity_id,
            result: version === null ? "rejected" : "applied",
            code: version === null ? "invalido" : null,
            message: version === null ? "Confira os campos e tente de novo." : null,
            version,
          },
        };
        estado.recibos[operacao.operation_id] = feito;
        guardar();
      }
      if (controle.perderRespostas > 0) {
        controle.perderRespostas--;
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      return feito.recibo;
    },
  };

  return { porta, controle };
}
