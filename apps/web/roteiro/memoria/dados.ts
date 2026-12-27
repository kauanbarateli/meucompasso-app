/**
 * O segundo adaptador da porta de dados, só para teste. Guarda tudo na aba, monta o bloco
 * pela mesma regra do serviço e deixa o roteiro programar falhas.
 */

import type { Relogio } from "@app/base/relogio";
import { diaCivilDe, type Fuso, somarDias } from "@app/base/tempo";
import { FalhaDeDados, type Operacao, type PortaDeDados, type Recibo } from "@app/cliente/dados";
import { montarListaDeTarefas, montarTarefasDeHoje, type TarefaDoDia } from "@app/tarefas/dominio";

import { type DesfechoDoEnvio, recusaDeProva } from "../envios.ts";
import { consultaBiblioteca, type EstadoDaBiblioteca, enviarBiblioteca } from "./biblioteca.ts";
import { aplicarAoHabito, type HabitoEmMemoria } from "./habitos.ts";

interface Estado {
  biblioteca?: EstadoDaBiblioteca;
  fuso: Fuso;
  tarefas: TarefaDoDia[];
  habitos: HabitoEmMemoria[];
  recibos: Record<string, { conteudo: string; recibo: Recibo }>;
}

export interface Controle {
  /** Quantos envios são aplicados sem a resposta chegar. */
  perderRespostas: number;
  /** O próximo envio fica no ar até alguém chamar `soltar`. */
  segurar: boolean;
  soltar(fim?: DesfechoDoEnvio): void;
  derrubarConsultas: boolean;
  falhaDaBiblioteca?: "sem_resposta" | "sem_permissao";
  proximaFalhaDeEnvio?: "aceite_pendente" | "indisponivel";
  corrigirPrimeiraLeitura(pagina: number, minutos: number): void;
  semSessaoDeProva: boolean;
  tarefasInvalidas: string | null;
  atrasoDasConsultas: number;
  /** Responde as perguntas por uma tarefa que ficaram esperando. */
  responderPerguntas(): void;
  /** Quantas leituras o serviço recebeu nesta página. */
  consultas: number;
  consultasPorNome: Record<string, number>;
  enviosPorNome: Record<string, number>;
  tarefaDeOntem(titulo: string): void;
  /** Põe hábitos prontos, com passado, no que o serviço guarda. */
  comHabitos(habitos: HabitoEmMemoria[]): void;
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
    : { fuso: fusoPedido ?? "America/Sao_Paulo", tarefas: [], habitos: [], recibos: {} };
  estado.habitos ??= [];
  estado.biblioteca ??= { livros: [], registros: [] };
  const biblioteca = estado.biblioteca;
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
    corrigirPrimeiraLeitura(pagina, minutos) {
      const registro = biblioteca.registros.find((item) => !item.deleted);
      if (!registro) throw new Error("Falta um registro sintético para corrigir.");
      registro.page = pagina;
      registro.minutes = minutos;
      registro.version++;
      guardar();
    },
    segurar: false,
    soltar() {},
    consultas: 0,
    consultasPorNome: {},
    enviosPorNome: {},
    derrubarConsultas: sessionStorage.getItem("derrubar") === "sim",
    semSessaoDeProva: false,
    tarefasInvalidas,
    atrasoDasConsultas: Number(sessionStorage.getItem("atraso") ?? 0),
    comHabitos(habitos) {
      estado.habitos.push(...habitos);
      guardar();
    },
    tarefaDeOntem(title) {
      estado.tarefas.push({
        id: crypto.randomUUID() as TarefaDoDia["id"],
        version: 1,
        title,
        description: "",
        due_on: somarDias(hoje(), -1),
        due_time: null,
        status: "open",
        completed_at: null,
      });
      guardar();
    },
  };

  function aplicar(operacao: Operacao) {
    const { command, entity_id, observed_version, changes, after } = operacao;
    if (command.endsWith("Habito") || command === "marcarDia" || command === "desmarcarDia") {
      return aplicarAoHabito(estado.habitos, operacao, hoje());
    }
    const atual = estado.tarefas.find((tarefa) => tarefa.id === entity_id);
    const novos = Object.fromEntries(
      Object.entries(changes).map(([campo, { next }]) => [campo, next]),
    );
    if (command === "criarTarefa") {
      if (atual) return null;
      const criada = {
        due_time: null,
        ...novos,
        id: entity_id,
        version: 1,
        status: "open",
        completed_at: null,
      } as TarefaDoDia;
      estado.tarefas.push(criada);
      return criada.version;
    }
    if (!atual) return null;
    const vista = after ? estado.recibos[after]?.recibo.version : observed_version;
    if (vista == null) return null;
    if (command === "excluirTarefa") {
      if (atual.deleted_at || vista !== atual.version) return null;
      atual.deleted_at = relogio.agora();
      return ++atual.version;
    }
    if (command === "restaurarTarefa") {
      if (
        atual.deleted_at &&
        Date.parse(relogio.agora()) - Date.parse(atual.deleted_at) >= 30 * 86400000
      )
        return null;
      atual.deleted_at = null;
      return ++atual.version;
    }
    if (atual.deleted_at) return null;
    const mudou = Object.entries(changes).some(([campo, { seen, next }]) => {
      const valor = atual[campo as keyof TarefaDoDia] ?? null;
      return valor !== seen && valor !== next;
    });
    if (mudou) return null;
    Object.assign(atual, novos, { version: atual.version + 1 });
    if (novos.due_on === null && novos.due_time === undefined) atual.due_time = null;
    if (novos.status) atual.completed_at = novos.status === "done" ? relogio.agora() : null;
    return atual.version;
  }

  const porta: PortaDeDados = {
    conta: "memoria",
    async consultar(nome, parametros) {
      controle.consultas++;
      controle.consultasPorNome[nome] = (controle.consultasPorNome[nome] ?? 0) + 1;
      await new Promise((pronto) => setTimeout(pronto, controle.atrasoDasConsultas));
      if (nome === "contasConectadas") return { servicos: [], conexoes: [], conectando: [] };
      if (nome === "exemploOutra") return { pronto: true };
      if (nome === "exemploExpiracao") {
        if (controle.semSessaoDeProva) throw new FalhaDeDados("sem_sessao", "Entre de novo.");
        return { pronto: true };
      }
      if (nome === "detalheDaTarefa" && segurarPergunta) {
        await new Promise<void>((pronto) => perguntas.push(pronto));
      }
      if (
        controle.falhaDaBiblioteca &&
        ["resumoDaBiblioteca", "historicoDeLeitura", "leituraAtual"].includes(nome)
      ) {
        throw new FalhaDeDados(controle.falhaDaBiblioteca, "Falha sintética da Biblioteca.");
      }
      if (controle.derrubarConsultas) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      if (nome === "detalheDaTarefa") {
        const tarefa = estado.tarefas.find(({ id }) => id === parametros?.id);
        if (tarefa && !tarefa.deleted_at) return structuredClone(tarefa);
      }
      if (nome === "listaDeTarefas") {
        const filtro = parametros?.status;
        const tarefas = estado.tarefas.filter((tarefa) =>
          filtro === "deleted"
            ? Boolean(tarefa.deleted_at) &&
              Date.parse(relogio.agora()) - Date.parse(tarefa.deleted_at as string) < 30 * 86400000
            : !tarefa.deleted_at && (!filtro || tarefa.status === filtro),
        );
        return montarListaDeTarefas(tarefas);
      }
      if (nome === "rotinaDeHabitos") {
        return structuredClone({ hoje: hoje(), fuso: estado.fuso, habitos: estado.habitos });
      }
      const leitura = consultaBiblioteca(biblioteca, nome, hoje(), estado.fuso, parametros);
      if (leitura !== undefined) return leitura;
      if (nome === "drive")
        return { items: [], total_bytes: 0, trash_bytes: 0, uploads_available: false };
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
      controle.enviosPorNome[operacao.command] =
        (controle.enviosPorNome[operacao.command] ?? 0) + 1;
      const falha = controle.proximaFalhaDeEnvio;
      delete controle.proximaFalhaDeEnvio;
      if (falha === "aceite_pendente")
        throw new FalhaDeDados(falha, "Leia e aceite os textos para continuar.");
      if (controle.segurar) {
        controle.segurar = false;
        const fim = await new Promise<DesfechoDoEnvio | undefined>((pronto) => {
          controle.soltar = pronto;
        });
        if (fim === "recusada") return recusaDeProva(operacao);
        if (fim === "sem_chegar") throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
        if (fim === "sem_resposta") controle.perderRespostas++;
      }
      const conteudo = JSON.stringify(operacao);
      let feito = estado.recibos[operacao.operation_id];
      if (feito && feito.conteudo !== conteudo) {
        throw new FalhaDeDados("conflito_de_recibo", "Operação repetida com outro conteúdo.");
      }
      if (!feito) {
        const leitura = enviarBiblioteca(biblioteca, operacao, hoje());
        const version = leitura ? null : aplicar(operacao);
        feito = {
          conteudo,
          recibo: leitura ?? {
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
      if (falha === "indisponivel") throw new FalhaDeDados(falha, SEM_RESPOSTA);
      if (controle.perderRespostas > 0) {
        controle.perderRespostas--;
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      return feito.recibo;
    },
  };

  return { porta, controle };
}
