/** Consultas e comandos da Agenda pelo mesmo caminho das demais escritas da conta. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, diaCivilDe, intervaloDoDia, somarDias } from "@app/base/tempo";
import {
  contasGoogleParaAgenda,
  eventosGoogleParaAgenda,
  inicioDaJanelaDeEventosGoogle,
} from "@app/conexoes/servidor";
import {
  type Campos,
  type Comando,
  type ComandoComImpedimento,
  type Contexto,
  definirServidor,
  SO_COMANDOS_E_BLOCOS,
} from "@app/servidor/modulo";
import { lerTarefasAbertas, lerTitulosDeTarefas } from "@app/tarefas/servidor";
import {
  eventoAlterado,
  eventoPedido,
  eventoRestaurado,
  exclusaoDeEvento,
  LIMITE_DE_RESERVAS_DA_TAREFA,
  mesPedido,
  novaReserva,
  novoEvento,
  ocorrenciaAlterada,
  painelPedido,
  preferenciaGoogleAlterada,
  reservaMovida,
  semanaPedida,
} from "./contrato.ts";
import {
  expandirSerie,
  horarioDaOcorrencia,
  inicioDaSemana,
  intervaloDoHorario,
  mesmoHorario,
  type Ocorrencia,
  type Quando,
  temOcorrencia,
} from "./dominio.ts";
import {
  comandoDeCriacaoDaAgenda,
  comandoDePropostaDaAgenda,
  comandoDePropostaSemDescricao,
  consultaDaAgendaExterna,
  consultaDeAgendasGoogle,
  consultaDePendenciasDaAgenda,
  type PortasDaAgendaExterna,
} from "./lib/alteracao-externa-servidor.ts";
import {
  gradeDoMes,
  montarAgendaDoPainel,
  montarAgendaDoSeuDia,
  montarMes,
  montarSemana,
  temFusoIncompativel,
} from "./lib/montagem.ts";
import {
  compromissosNaJanela,
  compromissosNasJanelas,
  DIAS_PARA_DESFAZER,
  detalheDoTitular,
  eReserva,
  evento,
  eventoExcluido,
  exportarAgenda,
  identificadorOcupado,
  impedimentoDaOcorrencia,
  removerEventos,
  reserva,
  reservaDoTitular,
  reservaExcluida,
  reservasAtivasDaTarefa,
} from "./lib/persistencia.ts";
import {
  excluirPreferenciasGoogle,
  preferenciaGoogle,
  preferenciasGoogle,
} from "./lib/preferencias-google.ts";
import { detalheDaReserva, podeLerTitulos, preencherTitulos } from "./lib/titulos.ts";
import { compromissoVinculavel } from "./lib/vinculavel.ts";

export { type CompromissoProprio, compromissosDaAgenda } from "./lib/para-avisos.ts";
export {
  criarSessoesDeEstudo,
  haSessaoGravada,
  horariosOcupados,
  retirarSessoesDeEstudo,
  type SessaoNaAgenda,
  sessoesNaAgenda,
} from "./lib/para-estudos.ts";
export {
  type FonteDeOcorrenciaParaTranscricao,
  ocorrenciaAutorizadaParaTranscricao,
} from "./lib/para-transcricao.ts";
export { eventoProprioExiste, temCompromissoAdiante } from "./lib/persistencia.ts";

const ESCREVER = "agenda.escrever";
const LER = "agenda.ler";

function recusaDaSerie({ quando }: Campos) {
  return quando && !temOcorrencia(quando as Quando)
    ? "A repetição precisa ter uma ocorrência até a data de término."
    : null;
}

async function impedirIdentificadorOcupado(contexto: Contexto, id: Id) {
  return (await identificadorOcupado(contexto, id))
    ? { code: "invalido", message: "Já existe um compromisso com esse identificador." }
    : null;
}

const criarEvento: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: evento,
  capacidade: ESCREVER,
  campos: novoEvento,
  regra: recusaDaSerie,
  impedimento: impedirIdentificadorOcupado,
};

async function conflitoDoHorarioVisto(contexto: Contexto, id: Id, campos: Campos) {
  const visto = campos.ocorrencia_vista as
    | Pick<Ocorrencia, "original_date" | "schedule">
    | undefined;
  if (!visto) return null;
  const evento = await detalheDoTitular(contexto, id);
  const atual = evento && horarioDaOcorrencia(evento.definition, visto.original_date);
  return atual && mesmoHorario(atual, visto.schedule) ? null : { conflito: "quando" };
}

const editarEvento: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "editar",
  entidade: evento,
  capacidade: ESCREVER,
  campos: eventoAlterado,
  regra: recusaDaSerie,
  impedimento: conflitoDoHorarioVisto,
};

const editarOcorrencia: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "editar",
  entidade: evento,
  capacidade: ESCREVER,
  campos: ocorrenciaAlterada,
  async impedimento(contexto, id, campos) {
    return (
      (await conflitoDoHorarioVisto(contexto, id, campos)) ??
      impedimentoDaOcorrencia(contexto, id, campos)
    );
  },
};

const excluirEvento: ComandoComImpedimento = {
  operacao: "editar",
  entidade: evento,
  capacidade: ESCREVER,
  campos: exclusaoDeEvento,
  exigeVersaoVista: (campos) => campos.excluido === true,
};

const restaurarEvento: Comando = {
  operacao: "editar",
  entidade: eventoExcluido,
  capacidade: ESCREVER,
  campos: eventoRestaurado,
};

const alterarPreferenciaGoogle: ComandoComImpedimento = {
  operacao: "editar",
  entidade: preferenciaGoogle,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "agenda.detalhes",
  campos: preferenciaGoogleAlterada,
  sigilosos: ["filter", "category_change"],
  async impedimento(contexto, _id, campos) {
    const mudanca = campos.category_change as { key: string; seen: string | null } | undefined;
    if (mudanca) {
      const atual = await preferenciasGoogle(contexto);
      if ((atual.categories[mudanca.key] ?? null) !== mudanca.seen)
        return { conflito: "category_change" };
    }
    if (!campos.filter) return null;
    const filtro = campos.filter as { hidden_connections: string[] };
    const contas = await contasGoogleParaAgenda(contexto);
    const anterior = await preferenciasGoogle(contexto);
    const permitidas = new Set([
      ...contas.map((conta) => conta.id),
      ...anterior.filter.hidden_connections,
    ]);
    return filtro.hidden_connections.every((id) => permitidas.has(id))
      ? null
      : { code: "invalido", message: "Escolha uma conta conectada." };
  },
};

const tarefaAusente = { code: "nao_encontrado", message: "Tarefa não encontrada." } as const;

const criarReserva: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: reserva,
  capacidade: ESCREVER,
  campos: novaReserva,
  async impedimento(contexto, id, campos) {
    if (!podeLerTitulos(contexto)) {
      return {
        code: "sem_permissao",
        message: "Reservar horário exige acesso à leitura de Tarefas.",
      };
    }
    const ocupado = await impedirIdentificadorOcupado(contexto, id);
    if (ocupado) return ocupado;
    const tarefa = campos.task_id as Id;
    return (await lerTitulosDeTarefas(contexto, [tarefa])).has(tarefa) ? null : tarefaAusente;
  },
};

const moverReserva: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "editar",
  entidade: reserva,
  capacidade: ESCREVER,
  campos: reservaMovida,
  async impedimento(contexto, id, campos) {
    const visto = campos.ocorrencia_vista as Pick<Ocorrencia, "schedule"> | undefined;
    if (visto) {
      const atual = await reservaDoTitular(contexto, id);
      if (!atual || !mesmoHorario(atual.definition.schedule, visto.schedule))
        return { conflito: "quando" };
    }
    if (!podeLerTitulos(contexto)) return null;
    return (await detalheDaReserva(contexto, id)) ? null : tarefaAusente;
  },
};

const excluirReserva: Comando = { ...excluirEvento, entidade: reserva };
const restaurarReserva: Comando = { ...restaurarEvento, entidade: reservaExcluida };

interface DiagnosticoDaSemana {
  evento: "projecao";
  nome: "semanaDaAgenda" | "mesDaAgenda" | "agendaDoPainel" | "agendaDoSeuDia";
  codigo: "ok" | "indisponivel";
  duracao_ms: number;
  contagem: number;
}

function estenderJanela(data: DiaCivil, dias: -4 | 4) {
  try {
    return somarDias(data, dias);
  } catch {
    return diaCivil(dias < 0 ? "0001-01-01" : "9999-12-31");
  }
}

/** Para quem precisa saber se uma tarefa já ganhou lugar na semana. */
export const tarefaTemTempoReservado = async (contexto: Contexto, tarefa: Id) =>
  (await reservasAtivasDaTarefa(contexto, tarefa)).length > 0;

export function criarAgendaNoServidor(
  registrar: (registro: DiagnosticoDaSemana) => void,
  externa?: PortasDaAgendaExterna,
) {
  function registrarProjecao(
    nome: DiagnosticoDaSemana["nome"],
    inicio: number,
    codigo: DiagnosticoDaSemana["codigo"],
    contagem: number,
  ) {
    registrar({
      evento: "projecao",
      nome,
      codigo,
      duracao_ms: Math.round(performance.now() - inicio),
      contagem,
    });
  }

  async function carregarSemana(
    contexto: Contexto,
    { date }: { date?: DiaCivil | undefined },
    nome: DiagnosticoDaSemana["nome"] = "semanaDaAgenda",
  ) {
    const inicio = performance.now();
    try {
      const fusoDaConta = contexto.fuso;
      const hoje = diaCivilDe(contexto.agora, fusoDaConta);
      const data = date ?? hoje;
      const comeco = nome !== "semanaDaAgenda" ? hoje : inicioDaSemana(data);
      // Cobre a diferença entre fusos e o evento de até 24h iniciado antes da janela.
      const desde = estenderJanela(comeco, -4);
      const ate = estenderJanela(somarDias(comeco, 7), 4);
      const linhas = await compromissosNaJanela(contexto, desde, ate);
      const compromissos = await preencherTitulos(contexto, linhas);
      const idsDasReservas = compromissos.flatMap((evento) =>
        evento.task_id ? [evento.task_id] : [],
      );
      const abertas =
        nome === "agendaDoSeuDia" ? await lerTarefasAbertas(contexto, idsDasReservas) : null;
      const eventos = compromissos.filter(
        (evento) =>
          (!abertas ||
            !evento.task_id ||
            (podeLerTitulos(contexto) && abertas.has(evento.task_id))) &&
          !temFusoIncompativel(evento),
      );
      const preferencias = await preferenciasGoogle(contexto);
      const contasGoogle = await contasGoogleParaAgenda(contexto);
      const externos = await eventosGoogleParaAgenda(contexto, {
        hidden_connections: preferencias.filter.hidden_connections,
        desde: intervaloDoDia(comeco, fusoDaConta).inicio,
        ate: intervaloDoDia(somarDias(comeco, 7), fusoDaConta).inicio,
        expandir: expandirSerie,
      });
      return {
        externos,
        preferencias,
        contasGoogle,
        mostrarDetalhesGoogle: contexto.temCapacidade?.("agenda.detalhes") === true,
        inicioRetencaoGoogle: inicioDaJanelaDeEventosGoogle(contexto.agora),
        fusoIncompativel: eventos.length !== compromissos.length,
        data,
        hoje,
        fusoDaConta,
        eventos,
        inicio,
        agora: contexto.agora,
        mostrarTitulos: podeLerTitulos(contexto),
      };
    } catch (erro) {
      registrarProjecao(nome, inicio, "indisponivel", 0);
      throw erro;
    }
  }

  /** O mês em semanas inteiras e o dia de hoje, numa leitura de cada fonte. */
  async function carregarMes(contexto: Contexto, { date }: { date?: DiaCivil | undefined }) {
    const inicio = performance.now();
    try {
      const fusoDaConta = contexto.fuso;
      const hoje = diaCivilDe(contexto.agora, fusoDaConta);
      const grade = gradeDoMes(date ?? hoje);
      const doDia = { starts_on: hoje, ends_before: somarDias(hoje, 1) };
      // A mesma folga de fuso da semana, em volta da grade e de hoje.
      const linhas = await compromissosNasJanelas(
        contexto,
        [grade, doDia].map(({ starts_on, ends_before }) => ({
          desde: estenderJanela(starts_on, -4),
          ate: estenderJanela(ends_before, 4),
        })),
      );
      const compromissos = await preencherTitulos(contexto, linhas);
      const eventos = compromissos.filter((evento) => !temFusoIncompativel(evento));
      const preferencias = await preferenciasGoogle(contexto);
      const lerGoogle = ({ starts_on, ends_before }: typeof grade) =>
        eventosGoogleParaAgenda(contexto, {
          hidden_connections: preferencias.filter.hidden_connections,
          desde: intervaloDoDia(starts_on, fusoDaConta).inicio,
          ate: intervaloDoDia(ends_before, fusoDaConta).inicio,
          expandir: expandirSerie,
        });
      const externos = await lerGoogle(grade);
      // Sem os detalhes, o Google devolve só os ocupados do intervalo: hoje fora da grade pede outro.
      const hojeForaDaGrade = hoje < grade.starts_on || hoje >= grade.ends_before;
      const externosDeHoje =
        hojeForaDaGrade && contexto.temCapacidade?.("agenda.detalhes") !== true
          ? await lerGoogle(doDia)
          : undefined;
      return {
        grade,
        externos,
        externosDeHoje,
        preferencias,
        fusoIncompativel: eventos.length !== compromissos.length,
        hoje,
        fusoDaConta,
        eventos,
        inicio,
        mostrarTitulos: podeLerTitulos(contexto),
      };
    } catch (erro) {
      registrarProjecao("mesDaAgenda", inicio, "indisponivel", 0);
      throw erro;
    }
  }

  return definirServidor({
    id: "agenda",
    /** O horário que a pessoa reservou na semana para a tarefa. */
    ligadoA: async (contexto, tipo, id) =>
      tipo === "tarefa" && (await tarefaTemTempoReservado(contexto, id)),
    desativacao: SO_COMANDOS_E_BLOCOS,
    rotulosDeCapacidade: { [LER]: "Ler a agenda", [ESCREVER]: "Alterar a agenda" },
    comandos: {
      criarEvento,
      editarEvento,
      editarOcorrencia,
      excluirEvento,
      restaurarEvento,
      criarReserva,
      moverReserva,
      excluirReserva,
      restaurarReserva,
      alterarPreferenciaGoogle,
      proporAlteracaoAgendaGoogle: comandoDePropostaDaAgenda(externa),
      proporCriacaoAgendaGoogle: comandoDeCriacaoDaAgenda(externa),
      proporAgendaSemDescricao: comandoDePropostaSemDescricao(externa),
    },
    ferramentas: [
      {
        nome: "agenda_semana",
        descricao:
          "Os compromissos da semana de uma data (AAAA-MM-DD). Sem data, a semana de hoje.",
        consulta: "semanaDaAgenda",
      },
    ],
    consultas: {
      leituraAgendaGoogle: consultaDaAgendaExterna(externa),
      agendasGoogleParaCriar: consultaDeAgendasGoogle(externa),
      pendenciaAgendaGoogle: consultaDePendenciasDaAgenda(externa),
      semanaDaAgenda: {
        capacidade: LER,
        entrada: semanaPedida,
        carregar: carregarSemana,
        montar(lida: Awaited<ReturnType<typeof carregarSemana>>) {
          try {
            const semana = {
              ...montarSemana(lida, lida.data, lida.fusoIncompativel),
              google_write_available: externa?.escritaDisponivel === true,
            };
            registrarProjecao("semanaDaAgenda", lida.inicio, "ok", semana.occurrences.length);
            return semana;
          } catch (erro) {
            registrarProjecao("semanaDaAgenda", lida.inicio, "indisponivel", 0);
            throw erro;
          }
        },
      },
      mesDaAgenda: {
        capacidade: LER,
        entrada: mesPedido,
        carregar: carregarMes,
        montar(lida: Awaited<ReturnType<typeof carregarMes>>) {
          try {
            const mes = montarMes(
              lida,
              { intervalo: lida.grade, externosDeHoje: lida.externosDeHoje },
              lida.fusoIncompativel,
            );
            registrarProjecao("mesDaAgenda", lida.inicio, "ok", mes.mes?.occurrences.length ?? 0);
            return mes;
          } catch (erro) {
            registrarProjecao("mesDaAgenda", lida.inicio, "indisponivel", 0);
            throw erro;
          }
        },
      },
      agendaDoPainel: {
        capacidade: LER,
        entrada: painelPedido,
        carregar: (contexto: Contexto) => carregarSemana(contexto, {}, "agendaDoPainel"),
        montar(lida: Awaited<ReturnType<typeof carregarSemana>>) {
          try {
            const painel = montarAgendaDoPainel(lida);
            registrarProjecao("agendaDoPainel", lida.inicio, "ok", painel.occurrences.length);
            return painel;
          } catch (erro) {
            registrarProjecao("agendaDoPainel", lida.inicio, "indisponivel", 0);
            throw erro;
          }
        },
      },
      agendaDoSeuDia: {
        capacidade: LER,
        entrada: painelPedido,
        carregar: (contexto: Contexto) => carregarSemana(contexto, {}, "agendaDoSeuDia"),
        montar(lida: Awaited<ReturnType<typeof carregarSemana>>) {
          try {
            const seuDia = montarAgendaDoSeuDia(lida);
            registrarProjecao("agendaDoSeuDia", lida.inicio, "ok", seuDia.occurrences.length);
            return seuDia;
          } catch (erro) {
            registrarProjecao("agendaDoSeuDia", lida.inicio, "indisponivel", 0);
            throw erro;
          }
        },
      },
      reservasDaTarefa: {
        capacidade: LER,
        entrada: eventoPedido,
        async carregar(contexto: Contexto, { id }: { id: string }) {
          if (!podeLerTitulos(contexto)) return null;
          const tarefa = id as Id;
          if (!(await lerTitulosDeTarefas(contexto, [tarefa])).has(tarefa)) return null;
          const linhas = await reservasAtivasDaTarefa(contexto, tarefa);
          return {
            time_zone: contexto.fuso,
            limited: linhas.length > LIMITE_DE_RESERVAS_DA_TAREFA,
            occurrences: linhas
              .slice(0, LIMITE_DE_RESERVAS_DA_TAREFA)
              .flatMap(({ id: event_id, definition }) =>
                eReserva(definition)
                  ? [{ event_id, ...intervaloDoHorario(definition.schedule, contexto.fuso) }]
                  : [],
              ),
          };
        },
        montar: (resultado) => resultado,
      },
      detalheDaReserva: {
        capacidade: LER,
        entrada: eventoPedido,
        carregar: (contexto: Contexto, { id }: { id: string }) =>
          detalheDaReserva(contexto, id as Id),
        montar: (linha) => linha,
      },
      detalheDoEvento: {
        capacidade: LER,
        entrada: eventoPedido,
        carregar: (contexto: Contexto, { id }: { id: string }) =>
          detalheDoTitular(contexto, id as Id),
        montar: (linha) => linha ?? null,
      },
    },
    // O que vai para a cópia do Mac, com o mesmo acesso da consulta que mostra cada um.
    copia: [
      { tipo: "evento", consulta: "detalheDoEvento", vista: "sync_agenda_event_records" },
      { tipo: "reserva", consulta: "detalheDaReserva", vista: "sync_agenda_reservation_records" },
      {
        tipo: "preferencia_agenda_google",
        consulta: "semanaDaAgenda",
        vista: "sync_agenda_preference_records",
      },
    ],
    vinculaveis: [compromissoVinculavel],
    inventario: [
      {
        tabela: "public.agenda_google_preferences",
        colunas: {
          owner_id: "identificacao",
          version: "tecnico",
          own_visible: "texto",
          hidden_connections: "identificacao",
          categories: "texto",
          changed_at: "tecnico",
          changed_channel: "tecnico",
        },
        guarda: "As contas exibidas na Agenda e as categorias escolhidas para eventos conectados.",
        para: "Lembrar o filtro e as categorias que você escolheu nos seus acessos.",
        prazo: "Enquanto a conta existir.",
        recebe: ["hospedagem", "banco"],
      },
      {
        tabela: "public.agenda_events",
        colunas: {
          owner_id: "identificacao",
          id: "tecnico",
          version: "tecnico",
          definition: "texto",
          first_on: "texto",
          last_on: "texto",
          created_at: "tecnico",
          changed_at: "tecnico",
          changed_channel: "tecnico",
          deleted_at: "tecnico",
        },
        guarda:
          "Título, local, descrição, categoria, horário, repetição e exceções de eventos na Agenda. Nas reservas, horário e identificador da tarefa ligada.",
        para: "Mostrar os compromissos da semana e permitir desfazer uma exclusão.",
        prazo:
          "Enquanto a conta existir. Você pode restaurar um compromisso da Agenda até o 30º dia após a exclusão. A limpeza diária apaga o compromisso em até 33 dias após a exclusão.",
        recebe: ["hospedagem", "banco"],
      },
    ],
    dadosDaConta: {
      leitura: {
        preferencias_google: {
          titulo: "Preferências de eventos conectados",
          arquivo: "preferencias-agenda-conectada",
          campos: {
            version: { rotulo: "Versão" },
            filter: { rotulo: "Contas exibidas" },
            categories: { rotulo: "Categorias escolhidas" },
          },
        },
        eventos: {
          titulo: "Compromissos da Agenda",
          arquivo: "compromissos-da-agenda",
          campos: {
            version: { rotulo: "Versão" },
            definition: { rotulo: "Compromisso e repetição" },
            created_at: { rotulo: "Criado em", formato: "instante" },
            changed_at: { rotulo: "Alterado em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        reservas: {
          titulo: "Reservas de tempo",
          arquivo: "reservas-de-tempo",
          campos: {
            version: { rotulo: "Versão" },
            definition: { rotulo: "Reserva e tarefa vinculada" },
            created_at: { rotulo: "Criada em", formato: "instante" },
            changed_at: { rotulo: "Alterada em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
      },
      async exportar(contexto) {
        return {
          ...(await exportarAgenda(contexto)),
          preferencias_google: await preferenciasGoogle(contexto),
        };
      },
      async excluirDoTitular(contexto) {
        await excluirPreferenciasGoogle(contexto);
        await removerEventos(contexto);
      },
    },
    excluidos: {
      prazoEmDias: DIAS_PARA_DESFAZER,
      apagarAnteriores: removerEventos,
    },
  });
}

/** A autorização de fotos também respeita a escolha de origens visíveis da Agenda. */
export async function podeMostrarFotoDaConta(contexto: Contexto, conexao: Id) {
  return !(await preferenciasGoogle(contexto)).filter.hidden_connections.includes(conexao);
}
