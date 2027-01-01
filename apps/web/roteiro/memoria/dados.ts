/**
 * O segundo adaptador da porta de dados, só para teste. Guarda tudo na aba, monta o bloco
 * pela mesma regra do serviço e deixa o roteiro programar falhas.
 */

import {
  diaDaChaveDaExcecao,
  eventoAlterado,
  LIMITE_DE_RESERVAS_DA_TAREFA,
  novaReserva,
  novoEvento,
  ocorrenciaAlterada,
  reservaMovida,
} from "@app/agenda/contrato";
import {
  aplicarMudanca,
  type Compromisso,
  type Evento,
  horarioDaOcorrencia,
  inicioDaSemana,
  intervaloDoHorario,
  mesmoHorario,
  type Ocorrencia,
  projetarIntervalo,
  projetarSemana,
  type ReservaDeTempo,
  selecionarAgendaDoSeuDia,
} from "@app/agenda/dominio";
import type { ConsultaDoDrive } from "@app/arquivos/contrato";
import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { diaCivil, diaCivilDe, type Fuso, instante, somarDias } from "@app/base/tempo";
import {
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
  type PortaDeDados,
  type Recibo,
} from "@app/cliente/dados";
import { type PreferenciaDoMenuNaTela, respostaDaPreferenciaDoMenu } from "@app/conta/contrato";
import { PREFERENCIA_INICIAL_DO_MENU } from "@app/conta/dominio";
import { respostaPersonagem } from "@app/habitos/contrato";
import { APARENCIA_INICIAL_DO_PERSONAGEM } from "@app/habitos/dominio";
import type { ResumoDaReuniao } from "@app/reunioes/contrato";
import { movimentoDaTarefa } from "@app/tarefas/contrato";
import {
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  planejarOrdemNoQuadro,
  situacaoDoMovimento,
  type TarefaDoDia,
} from "@app/tarefas/dominio";
import { type DesfechoDoEnvio, recusaDeProva } from "../envios.ts";
import { consultaBiblioteca, type EstadoDaBiblioteca, enviarBiblioteca } from "./biblioteca.ts";
import { ajustesDeIaDeProva, comandoDaIaDeProva } from "./dados-ia.ts";
import { aplicarAoHabito, type HabitoEmMemoria } from "./habitos.ts";
import { aplicarSugestaoDeProva, type SugestoesDeProva } from "./sugestoes.ts";

interface Estado {
  personagem?: ReturnType<typeof respostaPersonagem.parse>;
  menu?: PreferenciaDoMenuNaTela;
  ligacoesDeHabito?: { id: string; version: number; habit_id: string | null }[];
  preferenciaDeEstudos?: { version: number; selected: string | null };
  cursos?: { id: string; version: number; state: string; deleted: boolean }[];
  sessoesDeEstudo?: { id: string; version: number; state: string }[];
  perfisDoPainel?: { version: number; state: string | null };
  aparencia?: {
    theme: "sistema" | "claro" | "grafite";
    transparency: boolean;
    reduce_motion: boolean;
    version: number;
  };
  biblioteca?: EstadoDaBiblioteca;
  fuso: Fuso;
  tarefas: TarefaDoDia[];
  habitos: HabitoEmMemoria[];
  reservas?: ({ id: string; version?: number } & ReservaDeTempo)[];
  eventos?: (Evento & { version: number; exceptions_version: number; excluido?: boolean })[];
  recibos: Record<string, { conteudo: string; recibo: Recibo }>;
}

export interface Controle {
  /** Simula uma edição concorrente ou uma gravação local no próximo envio do visual. */
  proximoVisual?: "conflito" | "fila";
  negarRotina?: boolean;
  /** Prévia sintética do extrato, instalada pelo roteiro da tela. */
  previaDoExtrato?: unknown;
  importacoesDoExtrato?: unknown;
  /** Quantos envios são aplicados sem a resposta chegar. */
  perderRespostas: number;
  /** O próximo envio fica no ar até alguém chamar `soltar`. */
  segurar: boolean;
  soltar(fim?: DesfechoDoEnvio): void;
  derrubarConsultas: boolean;
  drive?: ConsultaDoDrive;
  googleContas?: unknown;
  googleArquivos?: unknown;
  googleNavegacao?: unknown;

  googleMetadados?: unknown;
  consultasDeCopia?: { conexao: string; item: string }[];
  operacoesDeCopia?: Operacao[];
  googleCopias?: {
    id: string;
    estado: "copiando" | "pronta" | "falhou";
    versao: number;
    motivo: string | null;
    formato: string;
    arquivo: string | null;
    criada_em: string;
    conexao: string;
    item: string;
    nome: string | null;
    destino: string | null;
  }[];
  sugestoesDeProva?: SugestoesDeProva;
  falhaDasRegras?: boolean;
  origemDaReuniao?: unknown;

  /** O que o serviço diz do armazenamento na capa do Painel. Sem nada, há onde guardar. */
  armazenamentoDeProva?: "desligado" | "sem_sinal" | "falha";
  projetosDeProva?: unknown;
  projetoDeProva?: unknown;
  vinculoDeProjetoDeProva?: {
    version: number;
    projeto: string | null;
    projetos: { id: string; nome: string }[];
  };
  falhaDoProjetoDaTarefa?: "sem_permissao";
  tarefasExternasDeProva?: { id: string; titulo: string }[];
  delegacoesDeProva?: unknown;

  resumoDaReuniao?: ResumoDaReuniao;
  falhaDoResumo?: boolean;
  falhaDaBiblioteca?: "sem_resposta" | "sem_permissao";
  proximaFalhaDeEnvio?: "aceite_pendente" | "indisponivel";
  corrigirPrimeiraLeitura(pagina: number, minutos: number): void;
  semSessaoDeProva: boolean;
  tarefasInvalidas: string | null;
  falhaDeListar?: "sem_resposta" | "sem_permissao";
  segurarLista: boolean;
  soltarLista(): void;
  soltarPerfis(): void;
  atrasoDasConsultas: number;
  /** Responde as perguntas por uma tarefa que ficaram esperando. */
  responderPerguntas(): void;
  responderSeuDia(): void;
  /** Quantas leituras o serviço recebeu nesta página. */
  consultas: number;
  consultasPorNome: Record<string, number>;
  enviosPorNome: Record<string, number>;
  tarefaDeOntem(
    titulo: string,
    dados?: { prazo?: "amanha" | "sem_data"; situacao?: TarefaDoDia["status"] },
  ): void;
  /** Põe hábitos prontos, com passado, no que o serviço guarda. */
  comHabitos(habitos: HabitoEmMemoria[]): void;
  /** Uma tarefa de hoje que já chega na situação pedida, como a que a web mudou. */
  tarefaDaWeb(titulo: string, situacao: TarefaDoDia["status"], hora: string): void;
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
  estado.cursos ??= [];
  estado.ligacoesDeHabito ??= [];
  estado.sessoesDeEstudo ??= [];
  estado.preferenciaDeEstudos ??= { version: 1, selected: null };
  estado.perfisDoPainel ??= { version: 1, state: null };
  estado.aparencia ??= { theme: "sistema", transparency: true, reduce_motion: false, version: 1 };
  estado.habitos ??= [];
  estado.biblioteca ??= { livros: [], registros: [] };
  const biblioteca = estado.biblioteca;
  const cenarioDaIa = sessionStorage.getItem("ajustes_ia_de_prova");
  const ajustesDeIa = ajustesDeIaDeProva(Boolean(cenarioDaIa));
  let regraDeTranscricao: {
    id: string;
    calendar_id: string;
    enabled: boolean;
    version: number;
  } | null = null;
  const calendarioDeTranscricao = "00000000-0000-4000-8000-000000000601";
  const vinculosDeTranscricao = new Map<
    string,
    { calendar_id: string; occurrence_key: string; version: number }
  >();
  let dispositivosDeTranscricao = [
    {
      id: "a".repeat(43),
      name: "Aparelho sintético",
      app_version: "0.1.0",
      access_expired: false,
      last_contact_at: "2026-03-16T14:00:00Z",
      last_received_at: null as string | null,
    },
  ];
  if (cenarioDaIa === "teto_atingido") ajustesDeIa.status = cenarioDaIa;
  const guardar = () => sessionStorage.setItem(CHAVE, JSON.stringify(estado));
  guardar();
  const hoje = () => diaCivilDe(relogio.agora(), estado.fuso);

  /** Ligado antes de recarregar: a pergunta por uma tarefa espera ser respondida. */
  let segurarPergunta = sessionStorage.getItem("segurar_pergunta") === "sim";
  const perguntas: (() => void)[] = [];
  let segurarSeuDia = sessionStorage.getItem("segurar_seu_dia") === "sim";
  const respostasDoSeuDia: (() => void)[] = [];
  const leiturasDaLista: (() => void)[] = [];
  let segurarPerfis = sessionStorage.getItem("segurar_perfis") === "sim";
  const leiturasDosPerfis: (() => void)[] = [];

  const controle: Controle = {
    soltarPerfis() {
      segurarPerfis = false;
      sessionStorage.removeItem("segurar_perfis");
      for (const responder of leiturasDosPerfis.splice(0)) responder();
    },
    responderSeuDia() {
      segurarSeuDia = false;
      sessionStorage.removeItem("segurar_seu_dia");
      for (const responder of respostasDoSeuDia.splice(0)) responder();
    },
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
    segurarLista: false,
    soltarLista() {
      controle.segurarLista = false;
      for (const ler of leiturasDaLista.splice(0)) ler();
    },
    atrasoDasConsultas: Number(sessionStorage.getItem("atraso") ?? 0),
    tarefaDaWeb(title, status, due_time) {
      estado.tarefas.push({
        id: crypto.randomUUID() as TarefaDoDia["id"],
        version: 1,
        title,
        description: "",
        due_on: hoje(),
        due_time,
        status,
        completed_at: null,
      });
      guardar();
    },
    comHabitos(habitos) {
      estado.habitos.push(...habitos);
      guardar();
    },
    tarefaDeOntem(title, { prazo, situacao = "open" } = {}) {
      const ontem = somarDias(hoje(), -1);
      estado.tarefas.push({
        id: crypto.randomUUID() as TarefaDoDia["id"],
        version: 1,
        title,
        description: "",
        due_on: prazo === "sem_data" ? null : prazo === "amanha" ? somarDias(hoje(), 1) : ontem,
        due_time: null,
        status: situacao,
        completed_at:
          situacao === "done"
            ? instante(new Date(Date.parse(relogio.agora()) - 86_400_000).toISOString())
            : null,
      });
      guardar();
    },
  };

  function conflitoDeHorario(operacao: Operacao) {
    const visto = operacao.changes.ocorrencia_vista?.next as
      | Pick<Ocorrencia, "original_date" | "schedule">
      | undefined;
    if (!visto) return null;
    const id = operacao.entity_id;
    if (operacao.command === "moverReserva") {
      const reserva = estado.reservas?.find((item) => item.id === id);
      if (reserva && !mesmoHorario(reserva.schedule, visto.schedule)) return reserva.version ?? 1;
    } else {
      const evento = estado.eventos?.find((item) => item.id === id && !item.excluido);
      const horario = evento && horarioDaOcorrencia(evento, visto.original_date);
      if (evento && (!horario || !mesmoHorario(horario, visto.schedule))) return evento.version;
    }
    return null;
  }

  function aplicar(operacao: Operacao) {
    const { command, entity_id, observed_version, changes, after } = operacao;
    if (command.endsWith("Habito") || command === "marcarDia" || command === "desmarcarDia") {
      return aplicarAoHabito(estado.habitos, operacao, hoje());
    }
    const atual = estado.tarefas.find((tarefa) => tarefa.id === entity_id);
    const novos = Object.fromEntries(
      Object.entries(changes).map(([campo, { next }]) => [campo, next]),
    );
    if (command === "ligarEstudoAoHabito") {
      const atual = estado.ligacoesDeHabito?.find((item) => item.id === entity_id);
      if ((atual?.version ?? 1) !== observed_version) return null;
      const habit_id = novos.habit_id as string | null;
      if (atual) return Object.assign(atual, { habit_id, version: atual.version + 1 }).version;
      estado.ligacoesDeHabito?.push({ id: entity_id, version: 2, habit_id });
      return 2;
    }
    if (command === "registrarSessaoEstudo" || command === "iniciarSessaoEstudo") {
      if (
        estado.sessoesDeEstudo?.some((item) => item.id === entity_id) ||
        typeof novos.state !== "string"
      )
        return null;
      estado.sessoesDeEstudo?.push({ id: entity_id, version: 1, state: novos.state });
      return 1;
    }
    if (
      [
        "pausarSessaoEstudo",
        "retomarSessaoEstudo",
        "encerrarSessaoEstudo",
        "corrigirSessaoEstudo",
        "desfazerSessaoEstudo",
      ].includes(command)
    ) {
      const sessao = estado.sessoesDeEstudo?.find((item) => item.id === entity_id);
      if (!sessao || sessao.version !== observed_version || typeof novos.state !== "string")
        return null;
      sessao.state = novos.state;
      return ++sessao.version;
    }
    if (command === "selecionarCurso") {
      const escolha = estado.preferenciaDeEstudos;
      if (
        !escolha ||
        escolha.version !== observed_version ||
        (novos.selected !== null && typeof novos.selected !== "string")
      )
        return null;
      escolha.selected = novos.selected as string | null;
      return ++escolha.version;
    }
    if (command === "aceitarCurso") {
      if (estado.cursos?.some((item) => item.id === entity_id) || typeof novos.state !== "string")
        return null;
      estado.cursos?.push({ id: entity_id, version: 1, state: novos.state, deleted: false });
      return 1;
    }
    if (["editarCurso", "excluirCurso", "restaurarCurso"].includes(command)) {
      const curso = estado.cursos?.find((item) => item.id === entity_id);
      if (!curso || curso.version !== observed_version) return null;
      if (typeof novos.state === "string") curso.state = novos.state;
      if (typeof novos.deleted === "boolean") curso.deleted = novos.deleted;
      return ++curso.version;
    }
    if (command === "mudarPainel") {
      const atual = estado.perfisDoPainel;
      const mudanca = changes.state;
      if (
        !atual ||
        entity_id !== "01990000-0000-7000-8000-000000000002" ||
        observed_version !== atual.version ||
        mudanca?.seen !== atual.state ||
        typeof mudanca.next !== "string"
      )
        return null;
      estado.perfisDoPainel = { version: atual.version + 1, state: mudanca.next };
      return estado.perfisDoPainel.version;
    }
    if (command === "mudarPersonagemDeHabitos") {
      const atual = estado.personagem;
      if (!atual || entity_id !== porta.conta || observed_version !== atual.version) return null;
      for (const [campo, valor] of Object.entries(changes)) {
        if (
          !(campo in atual) ||
          JSON.stringify(atual[campo as keyof typeof atual]) !== JSON.stringify(valor.seen)
        )
          return null;
      }
      const lida = respostaPersonagem.safeParse({
        ...atual,
        ...novos,
        version: atual.version + 1,
      });
      if (!lida.success) return null;
      estado.personagem = lida.data;
      return estado.personagem.version;
    }
    if (command === "mudarPreferenciaDoMenu") {
      const atual = estado.menu;
      if (!atual || entity_id !== porta.conta || observed_version !== atual.version) return null;
      for (const [campo, valor] of Object.entries(changes)) {
        if (
          !(campo in atual) ||
          JSON.stringify(atual[campo as keyof typeof atual]) !== JSON.stringify(valor.seen)
        )
          return null;
      }
      const lida = respostaDaPreferenciaDoMenu.safeParse({
        ...atual,
        ...novos,
        version: atual.version + 1,
      });
      if (!lida.success) return null;
      estado.menu = lida.data;
      return estado.menu.version;
    }
    if (command === "mudarAparencia") {
      const atual = estado.aparencia;
      if (!atual || entity_id !== porta.conta || observed_version !== atual.version) return null;
      for (const [campo, valor] of Object.entries(changes)) {
        if (!(campo in atual) || atual[campo as keyof typeof atual] !== valor.seen) return null;
      }
      const tema = novos.theme ?? atual.theme;
      const transparencia = novos.transparency ?? atual.transparency;
      const movimento = novos.reduce_motion ?? atual.reduce_motion;
      if (
        (tema !== "sistema" && tema !== "claro" && tema !== "grafite") ||
        typeof transparencia !== "boolean" ||
        typeof movimento !== "boolean"
      )
        return null;
      estado.aparencia = {
        theme: tema,
        transparency: transparencia,
        reduce_motion: movimento,
        version: atual.version + 1,
      };
      return estado.aparencia.version;
    }
    if (command === "criarEvento") {
      const lido = novoEvento.safeParse(novos);
      if (!lido.success || estado.eventos?.some(({ id }) => id === entity_id)) return null;
      const { quando, ...texto } = lido.data;
      estado.eventos ??= [];
      estado.eventos.push({
        ...texto,
        ...quando,
        id: entity_id,
        version: 1,
        exceptions_version: 0,
        exceptions: [],
      });
      return 1;
    }
    if (command === "editarEvento") {
      const registro = estado.eventos?.find(({ id }) => id === entity_id);
      const lido = eventoAlterado.safeParse(novos);
      if (!registro || registro.version !== observed_version || !lido.success) return null;
      const { quando, exceptions_version, ocorrencia_vista: _vista, ...texto } = lido.data;
      Object.assign(registro, texto, quando);
      if (exceptions_version === null) registro.exceptions = [];
      return ++registro.version;
    }
    if (command === "editarOcorrencia") {
      const registro = estado.eventos?.find(({ id }) => id === entity_id);
      const lido = ocorrenciaAlterada.safeParse(novos);
      const chave = Object.keys(novos).find((campo) => diaDaChaveDaExcecao(campo) !== null);
      const original_date = chave && diaDaChaveDaExcecao(chave);
      if (
        !registro ||
        registro.excluido ||
        registro.version !== observed_version ||
        !lido.success ||
        !chave ||
        !original_date
      )
        return null;
      const excecao = lido.data[chave] as { replacement: Compromisso | null } | null;
      if (excecao) {
        const { event } = aplicarMudanca(registro, {
          scope: "one",
          exception: { original_date, replacement: excecao.replacement },
        });
        if (!event) return null;
        registro.exceptions = event.exceptions;
      } else {
        registro.exceptions = registro.exceptions.filter(
          (item) => item.original_date !== original_date,
        );
      }
      registro.exceptions_version = ++registro.version;
      return registro.version;
    }
    if (command === "excluirEvento" || command === "restaurarEvento") {
      const registro = estado.eventos?.find(({ id }) => id === entity_id);
      const excluir = command === "excluirEvento";
      if (
        !registro ||
        Boolean(registro.excluido) === excluir ||
        registro.version !== observed_version
      )
        return null;
      registro.excluido = excluir;
      return ++registro.version;
    }
    if (command === "moverReserva") {
      const registro = estado.reservas?.find(({ id }) => id === entity_id);
      const lido = reservaMovida.safeParse(novos);
      if (!registro || (registro.version ?? 1) !== observed_version || !lido.success) return null;
      registro.schedule = lido.data.quando;
      registro.version = (registro.version ?? 1) + 1;
      return registro.version;
    }
    if (command === "criarReserva") {
      const lido = novaReserva.safeParse(novos);
      if (!lido.success || estado.reservas?.some(({ id }) => id === entity_id)) return null;
      const { task_id, quando } = lido.data;
      if (!estado.tarefas.some((tarefa) => tarefa.id === task_id && !tarefa.deleted_at))
        return null;
      estado.reservas ??= [];
      estado.reservas.push({ id: entity_id, task_id: task_id as Id, schedule: quando });
      return 1;
    }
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
    if (command === "moverTarefa") {
      const movimento = movimentoDaTarefa.safeParse(novos);
      if (!movimento.success) return null;
      const { source_column, column, before_id } = movimento.data.board_move;
      const status =
        source_column === column ? atual.status : situacaoDoMovimento(atual.status, column);
      if (!status) return null;
      const chaves = new Map(
        planejarOrdemNoQuadro(estado.tarefas, atual.id, {
          coluna: column,
          antesDe: before_id as TarefaDoDia["id"] | null,
        }).map(({ id, position }) => [id, position]),
      );
      for (const tarefa of estado.tarefas) {
        const position = chaves.get(tarefa.id);
        if (position) tarefa.position = position;
      }
      if (status !== atual.status) {
        atual.status = status;
        atual.completed_at = status === "done" ? relogio.agora() : null;
      }
      return ++atual.version;
    }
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
    conta: "01990000-0000-7000-8000-000000000001",
    async consultar(nome, parametros) {
      controle.consultas++;
      controle.consultasPorNome[nome] = (controle.consultasPorNome[nome] ?? 0) + 1;
      await new Promise((pronto) => setTimeout(pronto, controle.atrasoDasConsultas));
      if (nome === "sessoesDeEstudo")
        return { items: structuredClone(estado.sessoesDeEstudo ?? []) };
      if (nome === "planos") return { items: [] };
      if (nome === "preferenciaDeEstudos") return structuredClone(estado.preferenciaDeEstudos);
      if (nome === "ligacoesDeHabito")
        return { items: structuredClone(estado.ligacoesDeHabito ?? []) };
      if (nome === "habitosParaEstudos")
        return { items: (estado.habitos ?? []).map(({ id, nome }) => ({ id, nome })) };
      if (nome === "cursos")
        return { items: structuredClone(estado.cursos?.filter((curso) => !curso.deleted) ?? []) };
      if (nome === "curso")
        return structuredClone(
          estado.cursos?.find((curso) => curso.id === parametros?.id && !curso.deleted) ?? null,
        );
      if (nome === "perfisDoPainel") {
        if (sessionStorage.getItem("falhar_perfis") === "sim") {
          sessionStorage.removeItem("falhar_perfis");
          throw new FalhaDeDados("indisponivel", "Falha de prova.");
        }
        if (segurarPerfis)
          await new Promise<void>((responder) => leiturasDosPerfis.push(responder));
        return structuredClone(estado.perfisDoPainel);
      }
      if (nome === "ajustesDeIa") {
        if (cenarioDaIa === "sem_permissao")
          throw new FalhaDeDados("sem_permissao", "Sem permissão.");
        return structuredClone(ajustesDeIa);
      }
      if (nome === "regrasDeTranscricao")
        return {
          calendars: [
            {
              calendar_id: calendarioDeTranscricao,
              name: "Trabalho sintético",
              rule: structuredClone(regraDeTranscricao),
              next: null,
            },
          ],
        };
      if (nome === "transcricaoDaOcorrencia") {
        const documento = [...vinculosDeTranscricao].find(
          ([, vinculo]) =>
            vinculo.calendar_id === parametros?.calendario &&
            vinculo.occurrence_key === parametros?.ocorrencia,
        )?.[0];
        return { document_id: documento ?? null };
      }
      if (nome === "candidatosDeVinculoDeTranscricao") {
        const documento = parametros?.id ?? "";
        const candidatos = ["evento-a", "evento-b"].map((chave) => ({
          calendar_id: calendarioDeTranscricao,
          calendar_name: "Trabalho sintético",
          occurrence_key: chave,
          occurrence_version: "versao-sintetica",
          title: `Reunião ${chave}`,
          starts_at: "2026-03-16T14:00:00.000Z",
          ends_at: "2026-03-16T15:00:00.000Z",
        }));
        return { link: vinculosDeTranscricao.get(documento) ?? null, candidates: candidatos };
      }
      if (nome === "conexoesDeTranscricao")
        return { devices: structuredClone(dispositivosDeTranscricao) };
      if (nome === "atalhos") return { combos: "{}", version: 1 };
      if (nome === "contasConectadas")
        return structuredClone(
          controle.googleContas ?? { servicos: [], conexoes: [], conectando: [] },
        );
      if (nome === "arquivosGoogle") return structuredClone(controle.googleArquivos ?? null);
      if (nome === "navegarDriveGoogle") return structuredClone(controle.googleNavegacao ?? null);
      if (nome === "metadadosDaCopiaDoGoogle") {
        controle.consultasDeCopia ??= [];
        controle.consultasDeCopia.push({
          conexao: parametros?.conexao ?? "",
          item: parametros?.item ?? "",
        });
        return structuredClone(
          controle.googleMetadados ?? { disponivel: false, motivo: "origem_indisponivel" },
        );
      }
      if (nome === "copiasDoGoogle")
        return { copias: structuredClone(controle.googleCopias ?? []) };
      // A Central vazia: o sino está no Painel e a seção em Ajustes.
      if (nome === "centralDeAvisos") {
        return {
          agora: "2026-03-16T14:00:00.000Z",
          fuso: "America/Sao_Paulo",
          proximos: [],
          historico: [],
          naoVistos: 0,
          tipos: [{ tipo: "tarefa", rotulo: "Tarefas", ligado: true }],
        };
      }
      // Ninguém ocultou nem desativou nada. As linhas existem para a tela de Áreas ter o que
      // mostrar: a que não se desativa, com o motivo, e as que têm os dois botões.
      if (nome === "escolhasDeModulos")
        return {
          modulos: [
            { modulo: "painel", nome: "Painel", motivo: "É a tela inicial." },
            { modulo: "biblioteca", nome: "Biblioteca", motivo: null },
            { modulo: "projetos", nome: "Projetos", motivo: null },
          ].map((area) => ({
            ...area,
            id: null,
            version: null,
            oculto: false,
            desativado: false,
            desativavel: area.motivo === null,
            para: { conexoes: [], avisos: [], trabalhos: [] },
            antes: null,
          })),
        };
      if (nome === "preferenciasDeAvisos") {
        return {
          fuso: estado.fuso,
          emailDisponivel: true,
          emailConfirmado: false,
          tipos: [
            {
              tipo: "tarefa",
              rotulo: "Tarefas",
              ligado: true,
              emailLigado: false,
              id: null,
              version: null,
            },
            {
              tipo: "contaapagar",
              rotulo: "Contas a pagar",
              ligado: true,
              emailLigado: false,
              id: null,
              version: null,
            },
          ],
        };
      }
      if (nome === "previaDosAvisos") return { avisos: [] };
      // Nenhuma conta a pagar: o bloco está no Painel e a tela Finanças abre vazia.
      if (nome === "contasDoPainel") {
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          temContasBancarias: false,
          saldo: null,
          hoje: "2026-03-16",
          fuso: "America/Sao_Paulo",
          linhas: [],
          faltam: 0,
        };
      }
      if (nome === "contasDoMes") {
        const mes = parametros?.mes ?? "2026-03";
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          hoje: "2026-03-16",
          fuso: "America/Sao_Paulo",
          mes,
          contas: [],
          aPagar: 0,
          vencidas: [],
          vencidasAPagar: 0,
        };
      }
      if (nome === "previsaoDoMes") {
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          hoje: "2026-03-16",
          fuso: "America/Sao_Paulo",
          mes: parametros?.mes ?? "2026-03",
          aReceber: 0,
          aPagar: 0,
          receber: [],
        };
      }
      if (nome === "importacoesDeExtrato" && controle.previaDoExtrato)
        return structuredClone(
          controle.importacoesDoExtrato ?? {
            oculto: false,
            versaoDaPreferencia: 1,
            formato: null,
            lotes: [],
          },
        );
      if (nome === "extratoDoMes") {
        const contas = controle.previaDoExtrato
          ? [
              {
                id: "00000000-0000-4000-8000-000000000001",
                version: 1,
                nome: "Corrente sintética",
                tipo: "corrente",
                saldoInicial: 0,
                saldo: 0,
              },
            ]
          : [];
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          temContasBancarias: contas.length > 0,
          hoje: "2026-03-16",
          mes: parametros?.mes ?? "2026-03",
          contasBancarias: contas,
          saldo: null,
          resultado: 0,
          lancamentos: [],
        };
      }
      if (nome === "orcamentoDoMes") {
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          hoje: "2026-03-16",
          fuso: "America/Sao_Paulo",
          mes: parametros?.mes ?? "2026-03",
          orcamento: {
            registro: null,
            limites: {},
            anterior: {},
            limite: 0,
            gasto: 0,
            porcentagem: null,
            linhas: [],
          },
        };
      }
      if (nome === "metasDaConta") {
        return { oculto: false, versaoDaPreferencia: 1, hoje: "2026-03-16", metas: [] };
      }
      // Sem projeto em memória: o bloco diz que não há, e a tarefa fica sem coluna preenchida.
      if (nome === "projetos")
        return structuredClone(
          controle.projetosDeProva ?? { hoje: "2026-03-16", projetos: [], entregas: [] },
        );
      if (nome === "materiaisRecentes") return { materiais: [] };
      if (nome === "detalheDoProjeto") return structuredClone(controle.projetoDeProva ?? null);
      if (nome === "historicoDeDelegacoesDoProjeto")
        return structuredClone(controle.delegacoesDeProva ?? { itens: [], continuar: null });
      if (nome === "projetosDasTarefas") return { vinculos: [] };
      if (nome === "projetoDaTarefa") {
        if (controle.falhaDoProjetoDaTarefa)
          throw new FalhaDeDados("sem_permissao", "Sem permissão.");
        return structuredClone(
          controle.vinculoDeProjetoDeProva ?? { version: 1, projeto: null, projetos: [] },
        );
      }
      // Nulo: a nota, o compromisso e o livro em memória não mostram a parte de Projetos.
      if (nome === "projetosDoRegistro") return null;
      // Sem cartão em memória: a faixa não aparece.
      if (nome === "cartoes") {
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          hoje: "2026-03-16",
          temContasBancarias: false,
          cartoes: [],
          faltaPagar: 0,
          saldoApos: null,
        };
      }
      if (nome === "gastosDoPeriodo") {
        return {
          oculto: false,
          versaoDaPreferencia: 1,
          hoje: "2026-03-16",
          periodo: parametros?.periodo ?? "mes",
          gastos: {
            de: "2026-03-01",
            ate: "2026-03-16",
            total: 0,
            comparacao: {
              ate: "2026-03-16",
              atual: 0,
              anteriorDe: "2026-02-01",
              anteriorAte: "2026-02-16",
              anterior: 0,
            },
            dias: [],
            categorias: [],
          },
        };
      }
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
        [
          "resumoDaBiblioteca",
          "historicoDeLeitura",
          "leituraAtual",
          "estanteDaBiblioteca",
          "notasDasObras",
        ].includes(nome)
      ) {
        throw new FalhaDeDados(controle.falhaDaBiblioteca, "Falha sintética da Biblioteca.");
      }
      if (controle.derrubarConsultas) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      if (nome === "personagemDeHabitos") {
        estado.personagem ??= respostaPersonagem.parse({
          ...APARENCIA_INICIAL_DO_PERSONAGEM,
          id: porta.conta,
          version: 1,
        });
        return structuredClone(estado.personagem);
      }
      if (nome === "preferenciaDoMenu") {
        estado.menu ??= respostaDaPreferenciaDoMenu.parse({
          ...PREFERENCIA_INICIAL_DO_MENU,
          id: porta.conta,
          version: 1,
        });
        return structuredClone(estado.menu);
      }
      if (nome === "minhaConta")
        return {
          nome:
            sessionStorage.getItem("capturas-sinteticas") === "1"
              ? "Pessoa Sintética"
              : "Clara Sintética",
          email:
            sessionStorage.getItem("capturas-sinteticas") === "1"
              ? "pessoa-sintetica@exemplo.invalid"
              : "clara@exemplo.invalid",
          fuso: estado.fuso,
          aparencia: structuredClone(estado.aparencia),
        };
      if (nome === "detalheDaTarefa") {
        const tarefa = estado.tarefas.find(({ id }) => id === parametros?.id);
        if (tarefa && !tarefa.deleted_at) return structuredClone(tarefa);
      }
      if (nome === "listaDeTarefas") {
        if (controle.segurarLista) await new Promise<void>((ler) => leiturasDaLista.push(ler));
        if (controle.falhaDeListar)
          throw new FalhaDeDados(
            controle.falhaDeListar,
            controle.falhaDeListar === "sem_permissao"
              ? "Você não tem permissão para ver estas tarefas."
              : SEM_RESPOSTA,
          );
        const filtro = parametros?.status;
        const tarefas = estado.tarefas.filter((tarefa) =>
          filtro === "deleted"
            ? Boolean(tarefa.deleted_at) &&
              Date.parse(relogio.agora()) - Date.parse(tarefa.deleted_at as string) < 30 * 86400000
            : !tarefa.deleted_at && (!filtro || tarefa.status === filtro),
        );
        // Como o serviço, que responde com uma cópia: o comando seguinte muda o guardado, e não
        // a tarefa que a tela já leu.
        const externas = (controle.tarefasExternasDeProva ?? []).map(({ id, titulo }) => ({
          id: id as TarefaDoDia["id"],
          version: 1,
          title: titulo,
          description: "",
          due_on: null,
          completed_at: null,
          status: "open" as const,
          source: { id: "clickup", name: "ClickUp", original_status: "Aberta" },
        }));
        return structuredClone(montarListaDeTarefas(filtro ? tarefas : [...tarefas, ...externas]));
      }
      if (nome === "rotinaDeHabitos") {
        if (controle.negarRotina) throw new FalhaDeDados("sem_permissao", "Sem permissão.");
        return structuredClone({ hoje: hoje(), fuso: estado.fuso, habitos: estado.habitos });
      }
      if (nome === "detalheDoEvento") {
        const evento = estado.eventos?.find(({ id }) => id === parametros?.id);
        if (evento && !evento.excluido) {
          const { id, version, exceptions_version, ...definition } = evento;
          return { id, version, exceptions_version, definition };
        }
      }
      if (nome === "reservasDaTarefa") {
        const tarefa = estado.tarefas.find(
          ({ id, deleted_at }) => id === parametros?.id && !deleted_at,
        );
        if (!tarefa) throw new FalhaDeDados("nao_encontrado", "Tarefa não encontrada.");
        const reservas = (estado.reservas ?? []).filter(({ task_id }) => task_id === tarefa.id);
        return {
          time_zone: estado.fuso,
          limited: reservas.length > LIMITE_DE_RESERVAS_DA_TAREFA,
          occurrences: reservas
            .slice(-LIMITE_DE_RESERVAS_DA_TAREFA)
            .reverse()
            .map(({ id: event_id, schedule }) => ({
              event_id,
              ...intervaloDoHorario(schedule, estado.fuso),
            })),
        };
      }
      if (nome === "detalheDaReserva") {
        const reserva = estado.reservas?.find(({ id }) => id === parametros?.id);
        const tarefa = estado.tarefas.find(
          ({ id, deleted_at }) => id === reserva?.task_id && !deleted_at,
        );
        if (reserva && tarefa)
          return { ...reserva, title: tarefa.title, version: reserva.version ?? 1 };
      }
      if (nome === "semanaDaAgenda" || nome === "agendaDoPainel" || nome === "agendaDoSeuDia") {
        const reservas = (estado.reservas ?? []).flatMap((reserva): Evento[] => {
          const tarefa = estado.tarefas.find(
            ({ id, deleted_at, status }) =>
              id === reserva.task_id &&
              !deleted_at &&
              (nome !== "agendaDoSeuDia" || (status !== "done" && status !== "cancelled")),
          );
          return tarefa
            ? [
                {
                  ...reserva,
                  title: tarefa.title,
                  category: "work",
                  recurrence: null,
                  exceptions: [],
                },
              ]
            : [];
        });
        const eventos = [
          ...(estado.eventos ?? []).filter(({ excluido }) => !excluido),
          ...reservas,
        ];
        const today = hoje();
        const painel = nome !== "semanaDaAgenda";
        const date = parametros?.date ? diaCivil(parametros.date) : today;
        const semana = painel
          ? projetarIntervalo(
              eventos,
              today,
              estado.fuso,
              relogio.agora(),
              nome === "agendaDoSeuDia" ? Number.POSITIVE_INFINITY : undefined,
            )
          : projetarSemana(eventos, date, estado.fuso);
        const starts_on = painel ? inicioDaSemana(today) : semana.starts_on;
        const ocorrencias =
          nome === "agendaDoSeuDia"
            ? selecionarAgendaDoSeuDia(semana.occurrences, relogio.agora(), estado.fuso)
            : painel
              ? semana.occurrences.slice(0, 3)
              : semana.occurrences;
        return {
          ...semana,
          starts_on,
          ends_before: somarDias(starts_on, 7),
          today,
          time_zone: estado.fuso,
          occurrences: ocorrencias.map(({ description, ...dados }) => ({
            ...dados,
            has_description: Boolean(description),
          })),
        };
      }
      const leitura = consultaBiblioteca(biblioteca, nome, hoje(), estado.fuso, parametros);
      if (leitura !== undefined) return leitura;
      if (nome === "resumoDaReuniao") {
        if (controle.falhaDoResumo) {
          delete controle.falhaDoResumo;
          throw new FalhaDeDados("sem_resposta", "Sem resposta.");
        }
        return (
          controle.resumoDaReuniao ?? {
            revision: 1,
            version: null,
            status: "vazio",
            points: [],
            availability: "sem_fontes",
            estimated_cents: null,
            parts: null,
          }
        );
      }
      if (nome === "regrasPessoais" && controle.falhaDasRegras)
        throw new FalhaDeDados("indisponivel", SEM_RESPOSTA);
      if (nome === "regrasPessoais" && controle.sugestoesDeProva?.regras)
        return controle.sugestoesDeProva.regras;
      if (nome === "origemDaReuniao") return controle.origemDaReuniao ?? { origem: null };
      if (nome === "sugestoesDaReuniao")
        return (
          controle.sugestoesDeProva?.resposta ?? {
            revision: 1,
            version: null,
            status: "vazio",
            availability: "sem_fontes",
            estimated_cents: null,
            sent_all: true,
            items: [],
            cadastradas: [],
          }
        );
      if (nome === "detalheDaTranscricao" || nome === "trechosDaTranscricao") {
        const curta = "00000000-0000-4000-8000-000000000101";
        const longa = "00000000-0000-4000-8000-000000000102";
        if (parametros?.id !== curta && parametros?.id !== longa)
          throw new FalhaDeDados("nao_encontrado", "Transcrição não encontrada.");
        const quantidade = parametros.id === longa ? 3600 : 2;
        if (nome === "detalheDaTranscricao")
          return {
            title:
              parametros.id === longa
                ? "Reunião sintética de quatro horas"
                : "Reunião sintética curta",
            revision: 1,
            startedAt: "2026-03-16T14:00:00Z",
            durationMs: parametros.id === longa ? 14_400_000 : 15_000,
            speakers: [
              { id: "s1", label: "Pessoa 1", labelStatus: "confirmed" },
              { id: "s2", label: "Pessoa 2", labelStatus: "suggested" },
            ],
          };
        const offset = Number(parametros.offset ?? "0");
        const limite = Math.min(offset + 200, quantidade);
        const items = Array.from({ length: Math.max(0, limite - offset) }, (_, i) => {
          const posicao = offset + i;
          return {
            kind: "fala",
            id: `00000000-0000-4000-8000-${String(posicao + 1).padStart(12, "0")}`,
            speakerId: posicao % 2 ? "s2" : "s1",
            startMs: posicao * 4000,
            endMs: posicao * 4000 + 1000,
            text:
              posicao === 0 ? "<script>texto sintético</script>" : `Fala sintética ${posicao + 1}.`,
            flags: posicao === 1 ? ["uncertainVoice"] : [],
            part: 0,
            parts: 1,
          };
        });
        return { revision: 1, items, nextOffset: limite < quantidade ? limite : null };
      }
      if (nome === "drive") {
        return (
          controle.drive ?? { items: [], total_bytes: 0, trash_bytes: 0, uploads_available: false }
        );
      }
      if (nome === "tarefasDoSeuDia") {
        if (segurarSeuDia) await new Promise<void>((pronto) => respostasDoSeuDia.push(pronto));
        return structuredClone({
          hoje: hoje(),
          fuso: estado.fuso,
          tarefas: montarTarefasDoSeuDia(estado.tarefas, relogio.agora(), estado.fuso),
        });
      }
      // A captura grava no serviço; aqui ela só não tem nada.
      if (nome === "contagemDeCapturas") return { pendentes: 0 };
      if (nome === "capturaDeOrigem") return { captura: null };
      if (nome !== "tarefasDeHoje") throw new FalhaDeDados("nao_encontrado", "Sem consulta.");
      if (controle.tarefasInvalidas === "vazia") return {};
      const resposta = montarTarefasDeHoje({
        hoje: hoje(),
        fuso: estado.fuso,
        tarefas: estado.tarefas,
      });
      return controle.tarefasInvalidas === "fuso"
        ? { ...resposta, fuso: "Fuso/Desconhecido" }
        : structuredClone(resposta);
    },
    async consultarComCorpo(nome) {
      if (nome !== "extratos/previa" || !controle.previaDoExtrato)
        throw new FalhaDeDados("nao_encontrado", "Sem prévia sintética.");
      return structuredClone(controle.previaDoExtrato);
    },
    async enviar(operacao) {
      controle.enviosPorNome[operacao.command] =
        (controle.enviosPorNome[operacao.command] ?? 0) + 1;
      if (["copiarDoGoogle", "cancelarCopiaDoGoogle"].includes(operacao.command)) {
        controle.operacoesDeCopia ??= [];
        controle.operacoesDeCopia.push(structuredClone(operacao));
      }
      const visual =
        operacao.command === "mudarPersonagemDeHabitos" ? controle.proximoVisual : undefined;
      if (visual) delete controle.proximoVisual;
      if (visual === "conflito" && estado.personagem) {
        estado.personagem.shirt = "terracota";
        estado.personagem.version++;
        guardar();
        return {
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "conflict",
          version: estado.personagem.version,
          code: null,
          message: null,
        };
      }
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
        const conflito = conflitoDeHorario(operacao);
        let versaoDoVinculo: number | null = null;
        if (
          ["vincularTranscricaoAoEvento", "alterarVinculoDaTranscricao"].includes(operacao.command)
        ) {
          const anterior = vinculosDeTranscricao.get(operacao.entity_id);
          const calendario = operacao.changes.calendar_id?.next;
          const chave = operacao.changes.occurrence_key?.next;
          if (
            typeof calendario === "string" &&
            typeof chave === "string" &&
            (operacao.command === "vincularTranscricaoAoEvento"
              ? !anterior
              : anterior?.version === operacao.observed_version)
          ) {
            versaoDoVinculo = (anterior?.version ?? 0) + 1;
            vinculosDeTranscricao.set(operacao.entity_id, {
              calendar_id: calendario,
              occurrence_key: chave,
              version: versaoDoVinculo,
            });
          }
        }
        let versaoDaRegra: number | null = null;
        if (
          operacao.command === "criarRegraDeTranscricao" &&
          operacao.changes.calendar_id?.next === calendarioDeTranscricao &&
          !regraDeTranscricao
        ) {
          regraDeTranscricao = {
            id: operacao.entity_id,
            calendar_id: calendarioDeTranscricao,
            enabled: operacao.changes.enabled?.next === true,
            version: 1,
          };
          versaoDaRegra = 1;
        }
        if (
          operacao.command === "alterarRegraDeTranscricao" &&
          regraDeTranscricao?.id === operacao.entity_id &&
          regraDeTranscricao.version === operacao.observed_version &&
          typeof operacao.changes.enabled?.next === "boolean"
        ) {
          regraDeTranscricao = {
            ...regraDeTranscricao,
            enabled: operacao.changes.enabled.next,
            version: regraDeTranscricao.version + 1,
          };
          versaoDaRegra = regraDeTranscricao.version;
        }
        let versaoDoAparelho: number | null = null;
        if (controle.resumoDaReuniao && operacao.command === "gerarResumoDaReuniao") {
          controle.resumoDaReuniao = {
            ...controle.resumoDaReuniao,
            status: "pronto",
            version: (controle.resumoDaReuniao.version ?? 0) + 1,
            points: [{ texto: "Ponto sintético", falas: ["00000000-0000-4000-8000-000000000002"] }],
          };
          versaoDoAparelho = controle.resumoDaReuniao.version;
        }
        if (controle.resumoDaReuniao && operacao.command === "apagarResumoDaReuniao") {
          controle.resumoDaReuniao = {
            ...controle.resumoDaReuniao,
            status: "vazio",
            version: (controle.resumoDaReuniao.version ?? 0) + 1,
            points: [],
          };
          versaoDoAparelho = controle.resumoDaReuniao.version;
        }
        if (operacao.command === "encerrarConexaoDeTranscricao") {
          const id = operacao.changes.device_id?.next;
          if (dispositivosDeTranscricao.some((item) => item.id === id)) {
            dispositivosDeTranscricao = dispositivosDeTranscricao.filter((item) => item.id !== id);
            versaoDoAparelho = 1;
          }
        }
        let versaoDaCopia: number | null = null;
        if (operacao.command === "copiarDoGoogle") {
          const conexao = operacao.changes.connection_id?.next;
          const item = operacao.changes.item_id?.next;
          const formato = operacao.changes.formato?.next;
          const destino = operacao.changes.destino?.next;
          if (
            typeof conexao === "string" &&
            typeof item === "string" &&
            typeof formato === "string" &&
            (typeof destino === "string" || destino === null) &&
            operacao.changes.confirmou_organizacao?.next === true
          ) {
            controle.googleCopias ??= [];
            controle.googleCopias.unshift({
              id: operacao.entity_id,
              estado: "copiando",
              versao: 1,
              motivo: null,
              formato,
              arquivo: null,
              criada_em: relogio.agora(),
              conexao,
              item,
              nome: "Documento sintético",
              destino,
            });
            versaoDaCopia = 1;
          }
        }
        if (operacao.command === "cancelarCopiaDoGoogle") {
          const copia = controle.googleCopias?.find((item) => item.id === operacao.entity_id);
          if (copia && copia.estado === "copiando" && copia.versao === operacao.observed_version) {
            copia.estado = "falhou";
            copia.motivo = "cancelada";
            copia.versao++;
            versaoDaCopia = copia.versao;
          }
        }
        const versaoDaSugestao = controle.sugestoesDeProva
          ? aplicarSugestaoDeProva(controle.sugestoesDeProva, operacao)
          : null;
        const version =
          leitura || conflito !== null
            ? null
            : (versaoDaSugestao ??
              versaoDaCopia ??
              versaoDoVinculo ??
              versaoDaRegra ??
              versaoDoAparelho ??
              comandoDaIaDeProva(ajustesDeIa, operacao) ??
              aplicar(operacao));
        feito = {
          conteudo,
          recibo: leitura ?? {
            operation_id: operacao.operation_id,
            entity_id: operacao.entity_id,
            result: conflito !== null ? "conflict" : version === null ? "rejected" : "applied",
            code: version === null && conflito === null ? "invalido" : null,
            message:
              version === null && conflito === null ? "Confira os campos e tente de novo." : null,
            version: conflito ?? version,
          },
        };
        estado.recibos[operacao.operation_id] = feito;
        guardar();
      }
      if (visual === "fila" && feito.recibo.result === "applied")
        throw new FalhaGuardadaNaFila(operacao.entity_id);
      if (falha === "indisponivel") throw new FalhaDeDados(falha, SEM_RESPOSTA);
      if (controle.perderRespostas > 0) {
        controle.perderRespostas--;
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      return feito.recibo;
    },
  };

  return { porta, controle, perfisDoPainel: structuredClone(estado.perfisDoPainel) };
}
