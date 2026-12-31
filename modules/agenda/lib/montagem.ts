/**
 * A semana, o Painel e o Seu dia montados a partir do que já foi lido. Serve ao serviço e à cópia
 * do Mac, para as duas darem a mesma resposta aos mesmos dados.
 */
import { type DiaCivil, type Fuso, type Instante, somarDias } from "@app/base/tempo";
import type { categoriasGoogle, filtroGoogle } from "../contrato.ts";
import {
  type Evento,
  inicioDaSemana,
  LIMITE_DA_SEMANA,
  type Ocorrencia,
  projetarIntervalo,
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

export function montarSemana<Conta>(
  lida: SemanaLida<Conta>,
  data: DiaCivil,
  semFusoCompativel: boolean,
) {
  const { eventos, externos, preferencias, hoje, fusoDaConta, mostrarTitulos } = lida;
  const startsOn = inicioDaSemana(data);
  const semana = projetarIntervalo(
    eventos,
    startsOn,
    fusoDaConta,
    undefined,
    Number.POSITIVE_INFINITY,
  );
  const google = expandirEventosGoogle(externos, startsOn, fusoDaConta, preferencias.categories);
  const ocorrencias = [
    ...(preferencias.filter.own_visible
      ? resumirOcorrencias(semana.occurrences, mostrarTitulos)
      : []),
    ...google.externos,
    ...google.ocupados,
  ].sort(porHorario);
  return {
    ...semana,
    limited: google.limitada || ocorrencias.length > LIMITE_DA_SEMANA,
    today: hoje,
    time_zone: fusoDaConta,
    unsupported_time_zone: semFusoCompativel,
    ...(google.pendente && { google_series_pending: true }),
    ...contasNaTela(lida),
    occurrences: ocorrencias.slice(0, LIMITE_DA_SEMANA),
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
