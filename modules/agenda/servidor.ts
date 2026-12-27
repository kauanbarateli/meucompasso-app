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
  LIMITE_DA_SEMANA,
  mesmoHorario,
  type Ocorrencia,
  projetarIntervalo,
  type Quando,
  selecionarAgendaDoSeuDia,
  temOcorrencia,
} from "./dominio.ts";
import { expandirEventosGoogle } from "./lib/google-na-semana.ts";
import {
  compromissosNaJanela,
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

const excluirEvento: Comando = {
  operacao: "editar",
  entidade: evento,
  capacidade: ESCREVER,
  campos: exclusaoDeEvento,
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
  nome: "semanaDaAgenda" | "agendaDoPainel" | "agendaDoSeuDia";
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

function resumirOcorrencias(ocorrencias: Ocorrencia[], mostrarTitulos: boolean) {
  return ocorrencias.map(({ description, ...ocorrencia }) =>
    ocorrencia.task_id && !mostrarTitulos
      ? { busy: true as const, starts_at: ocorrencia.starts_at, ends_at: ocorrencia.ends_at }
      : { ...ocorrencia, has_description: Boolean(description) },
  );
}

/** Para quem precisa saber se uma tarefa já ganhou lugar na semana. */
export const tarefaTemTempoReservado = async (contexto: Contexto, tarefa: Id) =>
  (await reservasAtivasDaTarefa(contexto, tarefa)).length > 0;

export function criarAgendaNoServidor(registrar: (registro: DiagnosticoDaSemana) => void) {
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
      const fusoIncompativel = (zona: string) => /^[+-]/.test(zona);
      const eventos = compromissos.filter(
        (evento) =>
          (!abertas ||
            !evento.task_id ||
            (podeLerTitulos(contexto) && abertas.has(evento.task_id))) &&
          !fusoIncompativel(evento.schedule.time_zone) &&
          !evento.exceptions.some(
            (excecao) =>
              excecao.replacement && fusoIncompativel(excecao.replacement.schedule.time_zone),
          ),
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

  return definirServidor({
    id: "agenda",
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
    },
    consultas: {
      semanaDaAgenda: {
        capacidade: LER,
        entrada: semanaPedida,
        carregar: carregarSemana,
        montar(linhas: Awaited<ReturnType<typeof carregarSemana>>) {
          const {
            data,
            hoje,
            fusoDaConta,
            eventos,
            externos,
            preferencias,
            contasGoogle,
            mostrarDetalhesGoogle,
            inicioRetencaoGoogle,
            inicio,
            mostrarTitulos,
            fusoIncompativel,
          } = linhas;
          try {
            const startsOn = inicioDaSemana(data);
            const semana = projetarIntervalo(
              eventos,
              startsOn,
              fusoDaConta,
              undefined,
              Number.POSITIVE_INFINITY,
            );
            const google = expandirEventosGoogle(
              externos,
              startsOn,
              fusoDaConta,
              preferencias.categories,
            );
            const ocorrencias = [
              ...(preferencias.filter.own_visible
                ? resumirOcorrencias(semana.occurrences, mostrarTitulos)
                : []),
              ...google.externos,
              ...google.ocupados,
            ].sort(
              (a, b) =>
                a.starts_at.localeCompare(b.starts_at) || b.ends_at.localeCompare(a.ends_at),
            );
            registrarProjecao(
              "semanaDaAgenda",
              inicio,
              "ok",
              Math.min(ocorrencias.length, LIMITE_DA_SEMANA),
            );
            return {
              ...semana,
              limited: google.limitada || ocorrencias.length > LIMITE_DA_SEMANA,
              today: hoje,
              time_zone: fusoDaConta,
              unsupported_time_zone: fusoIncompativel,
              ...(google.pendente && { google_series_pending: true }),
              ...(mostrarDetalhesGoogle &&
                contasGoogle.length > 0 && {
                  google: {
                    version: preferencias.version,
                    filter: preferencias.filter,
                    accounts: contasGoogle,
                    retention_start: inicioRetencaoGoogle,
                  },
                }),
              occurrences: ocorrencias.slice(0, LIMITE_DA_SEMANA),
            };
          } catch (erro) {
            registrarProjecao("semanaDaAgenda", inicio, "indisponivel", 0);
            throw erro;
          }
        },
      },
      agendaDoPainel: {
        capacidade: LER,
        entrada: painelPedido,
        carregar: (contexto: Contexto) => carregarSemana(contexto, {}, "agendaDoPainel"),
        montar({
          hoje,
          fusoDaConta,
          eventos,
          externos,
          preferencias,
          contasGoogle,
          mostrarDetalhesGoogle,
          inicioRetencaoGoogle,
          agora,
          inicio,
          mostrarTitulos,
        }: Awaited<ReturnType<typeof carregarSemana>>) {
          try {
            const { occurrences } = projetarIntervalo(
              eventos,
              hoje,
              fusoDaConta,
              agora,
              Number.POSITIVE_INFINITY,
            );
            const google = expandirEventosGoogle(
              externos,
              hoje,
              fusoDaConta,
              preferencias.categories,
            );
            const proximos = [
              ...(preferencias.filter.own_visible
                ? resumirOcorrencias(occurrences, mostrarTitulos)
                : []),
              ...google.externos,
              ...google.ocupados,
            ]
              .filter((item) => item.ends_at > agora)
              .sort(
                (a, b) =>
                  a.starts_at.localeCompare(b.starts_at) || b.ends_at.localeCompare(a.ends_at),
              )
              .slice(0, 3);
            const starts_on = inicioDaSemana(hoje);
            registrarProjecao("agendaDoPainel", inicio, "ok", proximos.length);
            return {
              starts_on,
              ends_before: somarDias(starts_on, 7),
              today: hoje,
              time_zone: fusoDaConta,
              ...(mostrarDetalhesGoogle &&
                contasGoogle.length > 0 && {
                  google: {
                    version: preferencias.version,
                    filter: preferencias.filter,
                    accounts: contasGoogle,
                    retention_start: inicioRetencaoGoogle,
                  },
                }),
              occurrences: proximos,
            };
          } catch (erro) {
            registrarProjecao("agendaDoPainel", inicio, "indisponivel", 0);
            throw erro;
          }
        },
      },
      agendaDoSeuDia: {
        capacidade: LER,
        entrada: painelPedido,
        carregar: (contexto: Contexto) => carregarSemana(contexto, {}, "agendaDoSeuDia"),
        montar({
          hoje,
          fusoDaConta,
          eventos,
          agora,
          inicio,
          mostrarTitulos,
        }: Awaited<ReturnType<typeof carregarSemana>>) {
          try {
            const { occurrences } = projetarIntervalo(
              eventos,
              hoje,
              fusoDaConta,
              agora,
              Number.POSITIVE_INFINITY,
            );
            const escolhidas = selecionarAgendaDoSeuDia(occurrences, agora, fusoDaConta);
            registrarProjecao("agendaDoSeuDia", inicio, "ok", escolhidas.length);
            const starts_on = inicioDaSemana(hoje);
            return {
              starts_on,
              ends_before: somarDias(starts_on, 7),
              today: hoje,
              time_zone: fusoDaConta,
              occurrences: resumirOcorrencias(escolhidas, mostrarTitulos),
            };
          } catch (erro) {
            registrarProjecao("agendaDoSeuDia", inicio, "indisponivel", 0);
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
