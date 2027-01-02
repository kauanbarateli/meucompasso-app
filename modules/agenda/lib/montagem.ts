/**
 * A semana, o mês, o Painel e o Seu dia montados a partir do que já foi lido. Serve ao serviço, à cópia
 * do Mac e ao que o aparelho guarda, para darem a mesma resposta aos mesmos dados.
 */
import type { Id } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
  somarDias,
} from "@app/base/tempo";
import {
  type categoriasGoogle,
  type filtroGoogle,
  LIMITE_DE_RESERVAS_DA_TAREFA,
} from "../contrato.ts";
import {
  type Evento,
  inicioDaSemana,
  intervaloDoHorario,
  LIMITE_DA_SEMANA,
  type Ocorrencia,
  periodosOcupados,
  projetarIntervalo,
  type ReservaDeTempo,
  selecionarAgendaDoSeuDia,
} from "../dominio.ts";
import { expandirEventosGoogle, type LinhaDoGoogle } from "./google-na-semana.ts";

export interface PreferenciasDaAgenda {
  version: number;
  filter: ReturnType<typeof filtroGoogle.parse>;
  categories: ReturnType<typeof categoriasGoogle.parse>;
}

export interface SemanaLida<Conta> {
  eventos: readonly Evento[];
  externos: readonly LinhaDoGoogle[];
  preferencias: PreferenciasDaAgenda;
  contasGoogle: readonly Conta[];
  mostrarDetalhesGoogle: boolean;
  inicioRetencaoGoogle: string;
  hoje: DiaCivil;
  fusoDaConta: Fuso;
  agora: Instante;
  mostrarTitulos: boolean;
}

const fusoIncompativel = (zona: string) => /^[+-]/.test(zona);

/** Fuso escrito como deslocamento não se projeta: o compromisso fica fora, e a tela avisa. */
export function temFusoIncompativel({ schedule, exceptions }: Evento) {
  return (
    fusoIncompativel(schedule.time_zone) ||
    exceptions.some(
      ({ replacement }) => replacement && fusoIncompativel(replacement.schedule.time_zone),
    )
  );
}

function estenderJanela(data: DiaCivil, dias: -4 | 4) {
  try {
    return somarDias(data, dias);
  } catch {
    return diaCivil(dias < 0 ? "0001-01-01" : "9999-12-31");
  }
}

/** Cobre a diferença entre fusos e o evento de até 24h iniciado antes da janela. */
export function janelaDaLeitura(starts_on: DiaCivil, ends_before: DiaCivil) {
  return { desde: estenderJanela(starts_on, -4), ate: estenderJanela(ends_before, 4) };
}

/** A reserva entra na semana como um evento de trabalho com o título da tarefa. */
export function reservaComoEvento(
  id: string,
  reserva: ReservaDeTempo,
  titulo: string,
  mostrarTitulos: boolean,
): Evento {
  return {
    id,
    ...reserva,
    title: mostrarTitulos ? titulo : "",
    category: "work",
    recurrence: null,
    exceptions: [],
  };
}

/**
 * Fica fora o compromisso de fuso que não se projeta e, quando `abertas` vem (é o caso do Seu dia),
 * a reserva de tarefa que não está entre elas.
 */
export function compromissosQueAparecem(
  compromissos: readonly Evento[],
  abertas: { has(id: Id): boolean } | null,
) {
  return compromissos.filter(
    (evento) =>
      (!abertas || !evento.task_id || abertas.has(evento.task_id)) && !temFusoIncompativel(evento),
  );
}

/**
 * Os horários que os compromissos com hora tomam de `de` até antes de `ate`, lidos semana a semana
 * desde a véspera, para o que atravessa a meia-noite. `externos` soma os de fora em cada semana.
 */
export function periodosDosCompromissos(
  compromissos: readonly Evento[],
  fusoDaConta: Fuso,
  de: DiaCivil,
  ate: DiaCivil,
  externos: (dia: DiaCivil) => readonly { starts_at: string; ends_at: string }[] = () => [],
) {
  const tomados: { starts_at: string; ends_at: string }[] = [];
  for (let dia = somarDias(de, -1); dia < ate; dia = somarDias(dia, 7)) {
    const { occurrences } = projetarIntervalo(
      compromissos,
      dia,
      fusoDaConta,
      undefined,
      Number.POSITIVE_INFINITY,
    );
    tomados.push(
      ...occurrences.filter(({ schedule }) => schedule.time !== null),
      ...externos(dia),
    );
  }
  return periodosOcupados(tomados, fusoDaConta, de, ate);
}

/** As reservas de uma tarefa, já da mais nova para a mais antiga. */
export function montarReservasDaTarefa(
  reservas: readonly { id: string; definition: ReservaDeTempo }[],
  fusoDaConta: Fuso,
) {
  return {
    time_zone: fusoDaConta,
    limited: reservas.length > LIMITE_DE_RESERVAS_DA_TAREFA,
    occurrences: reservas
      .slice(0, LIMITE_DE_RESERVAS_DA_TAREFA)
      .map(({ id: event_id, definition }) => ({
        event_id,
        ...intervaloDoHorario(definition.schedule, fusoDaConta),
      })),
  };
}

function resumirOcorrencias(ocorrencias: Ocorrencia[], mostrarTitulos: boolean) {
  return ocorrencias.map(({ description, ...ocorrencia }) =>
    ocorrencia.task_id && !mostrarTitulos
      ? { busy: true as const, starts_at: ocorrencia.starts_at, ends_at: ocorrencia.ends_at }
      : { ...ocorrencia, has_description: Boolean(description) },
  );
}

const porHorario = (
  a: { starts_at: string; ends_at: string },
  b: { starts_at: string; ends_at: string },
) => a.starts_at.localeCompare(b.starts_at) || b.ends_at.localeCompare(a.ends_at);

function contasNaTela<Conta>({
  mostrarDetalhesGoogle,
  contasGoogle,
  preferencias,
  inicioRetencaoGoogle,
}: SemanaLida<Conta>) {
  return (
    mostrarDetalhesGoogle &&
    contasGoogle.length > 0 && {
      google: {
        version: preferencias.version,
        filter: preferencias.filter,
        accounts: contasGoogle,
        retention_start: inicioRetencaoGoogle,
      },
    }
  );
}

type LidaNoPeriodo = Pick<
  SemanaLida<unknown>,
  "eventos" | "externos" | "preferencias" | "hoje" | "fusoDaConta" | "mostrarTitulos"
>;

interface Intervalo {
  starts_on: DiaCivil;
  ends_before: DiaCivil;
}

/** O que é da conta e o que veio do Google, em ordem, num intervalo de dias civis. */
function juntarPeriodo(
  { eventos, preferencias, fusoDaConta, mostrarTitulos }: LidaNoPeriodo,
  externos: readonly LinhaDoGoogle[],
  starts_on: DiaCivil,
  dias: number,
) {
  const proprios = projetarIntervalo(
    eventos,
    starts_on,
    fusoDaConta,
    undefined,
    Number.POSITIVE_INFINITY,
    dias,
  );
  const google = expandirEventosGoogle(
    externos,
    starts_on,
    fusoDaConta,
    preferencias.categories,
    dias,
  );
  const ocorrencias = [
    ...(preferencias.filter.own_visible
      ? resumirOcorrencias(proprios.occurrences, mostrarTitulos)
      : []),
    ...google.externos,
    ...google.ocupados,
  ].sort(porHorario);
  return {
    starts_on,
    ends_before: proprios.ends_before,
    ocorrencias,
    limitada: google.limitada || ocorrencias.length > LIMITE_DA_SEMANA,
    pendente: google.pendente,
  };
}

export function montarSemana<Conta>(
  lida: SemanaLida<Conta>,
  data: DiaCivil,
  semFusoCompativel: boolean,
) {
  const { externos, hoje, fusoDaConta } = lida;
  const semana = juntarPeriodo(lida, externos, inicioDaSemana(data), 7);
  return {
    starts_on: semana.starts_on,
    ends_before: semana.ends_before,
    limited: semana.limitada,
    today: hoje,
    time_zone: fusoDaConta,
    unsupported_time_zone: semFusoCompativel,
    ...(semana.pendente && { google_series_pending: true }),
    ...contasNaTela(lida),
    occurrences: semana.ocorrencias.slice(0, LIMITE_DA_SEMANA),
  };
}

/**
 * As semanas inteiras que a tela desenha para o mês de um dia. O calendário da tela importa o
 * cliente, que o serviço não alcança; um teste mantém as duas contas iguais.
 */
export function gradeDoMes(dia: DiaCivil): Intervalo {
  const primeiro = diaCivil(`${dia.slice(0, 7)}-01`);
  const seguinte = diaCivil(`${somarDias(primeiro, 31).slice(0, 7)}-01`);
  return {
    starts_on: inicioDaSemana(primeiro),
    ends_before: somarDias(inicioDaSemana(somarDias(seguinte, -1)), 7),
  };
}

/**
 * Passando do limite, a lista para no último dia que coube inteiro. Como ela está em ordem de
 * início, antes do dia do primeiro que ficou de fora não falta nada; dali em diante o mês não cobre.
 */
function diasInteirosNoLimite(periodo: ReturnType<typeof juntarPeriodo>, fusoDaConta: Fuso) {
  const fora = periodo.ocorrencias[LIMITE_DA_SEMANA];
  if (!fora) return { ends_before: periodo.ends_before, occurrences: periodo.ocorrencias };
  const diaDe = (inicio: string) => diaCivilDe(instante(inicio), fusoDaConta);
  const ends_before = diaDe(fora.starts_at);
  return {
    ends_before,
    occurrences: periodo.ocorrencias.filter(({ starts_at }) => diaDe(starts_at) < ends_before),
  };
}

/**
 * O mês e o dia de hoje, no formato que o resumo da tela recebe. Sem `intervalo`, ou quando nenhum
 * dia dele pode ser afirmado, `mes` não vai: ausência não é lista vazia. `externosDeHoje` existe
 * para quem só recebe os horários ocupados do intervalo pedido e tem hoje fora da grade.
 */
export function montarMes(
  lida: LidaNoPeriodo,
  {
    intervalo,
    externosDeHoje,
  }: { intervalo?: Intervalo | undefined; externosDeHoje?: readonly LinhaDoGoogle[] | undefined },
  semFusoCompativel: boolean,
) {
  const { hoje, fusoDaConta } = lida;
  const doDia = juntarPeriodo(lida, externosDeHoje ?? lida.externos, hoje, 1);
  const grade =
    intervalo &&
    juntarPeriodo(
      lida,
      lida.externos,
      intervalo.starts_on,
      (Date.parse(intervalo.ends_before) - Date.parse(intervalo.starts_on)) / 86_400_000,
    );
  const coberto = grade && diasInteirosNoLimite(grade, fusoDaConta);
  return {
    today: hoje,
    time_zone: fusoDaConta,
    ...(grade &&
      coberto &&
      coberto.ends_before > grade.starts_on && {
        mes: {
          starts_on: grade.starts_on,
          ends_before: coberto.ends_before,
          time_zone: fusoDaConta,
          limited: grade.limitada,
          occurrences: coberto.occurrences,
        },
      }),
    hoje: {
      starts_on: doDia.starts_on,
      ends_before: doDia.ends_before,
      time_zone: fusoDaConta,
      limited: doDia.limitada,
      occurrences: doDia.ocorrencias.slice(0, LIMITE_DA_SEMANA),
    },
    unsupported_time_zone: semFusoCompativel,
    ...((grade?.pendente || doDia.pendente) && { google_series_pending: true }),
  };
}

export function montarAgendaDoPainel<Conta>(lida: SemanaLida<Conta>) {
  const { eventos, externos, preferencias, hoje, fusoDaConta, agora, mostrarTitulos } = lida;
  const { occurrences } = projetarIntervalo(
    eventos,
    hoje,
    fusoDaConta,
    agora,
    Number.POSITIVE_INFINITY,
  );
  const google = expandirEventosGoogle(externos, hoje, fusoDaConta, preferencias.categories);
  const proximos = [
    ...(preferencias.filter.own_visible ? resumirOcorrencias(occurrences, mostrarTitulos) : []),
    ...google.externos,
    ...google.ocupados,
  ]
    .filter((item) => item.ends_at > agora)
    .sort(porHorario)
    .slice(0, 3);
  const starts_on = inicioDaSemana(hoje);
  return {
    starts_on,
    ends_before: somarDias(starts_on, 7),
    today: hoje,
    time_zone: fusoDaConta,
    ...contasNaTela(lida),
    occurrences: proximos,
  };
}

/** Os eventos já vêm sem as reservas de tarefas fechadas, que só quem leu as tarefas sabe. */
export function montarAgendaDoSeuDia<Conta>({
  eventos,
  hoje,
  fusoDaConta,
  agora,
  mostrarTitulos,
}: SemanaLida<Conta>) {
  const { occurrences } = projetarIntervalo(
    eventos,
    hoje,
    fusoDaConta,
    agora,
    Number.POSITIVE_INFINITY,
  );
  const escolhidas = selecionarAgendaDoSeuDia(occurrences, agora, fusoDaConta);
  const starts_on = inicioDaSemana(hoje);
  return {
    starts_on,
    ends_before: somarDias(starts_on, 7),
    today: hoje,
    time_zone: fusoDaConta,
    occurrences: resumirOcorrencias(escolhidas, mostrarTitulos),
  };
}
