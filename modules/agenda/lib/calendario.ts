import { type DiaCivil, diaCivil, diaCivilDe, type Instante, somarDias } from "@app/base/tempo";
import { inicioDaSemana, ocorrenciasNoDia } from "../dominio.ts";
import type { Semana } from "./semana.ts";

type Periodo = Pick<Semana, "starts_on" | "ends_before" | "time_zone" | "occurrences" | "limited">;

/** A grade de horários pode marcar blocos ocupados. O mês só lista compromissos visíveis. */
export function semOcupados<T extends Periodo>(periodo: T): T {
  return { ...periodo, occurrences: periodo.occurrences.filter((item) => !item.busy) };
}

/** Recebe períodos já filtrados da mesma conta. Ausência de cobertura não é uma lista vazia. */
export function resumoDaAgenda(
  semana: Periodo,
  agora: Instante,
  complemento: { mes?: Periodo; hoje?: Periodo } = {},
) {
  const hoje = diaCivilDe(agora, semana.time_zone);
  const cobre = (periodo: Periodo | undefined, data: DiaCivil): periodo is Periodo =>
    !!periodo &&
    periodo.time_zone === semana.time_zone &&
    data >= periodo.starts_on &&
    data < periodo.ends_before;
  const naSemana = (data: DiaCivil) => cobre(semana, data);
  const trechos = (data: DiaCivil) => {
    const periodo = naSemana(data) ? semana : complemento.mes;
    if (!cobre(periodo, data)) return undefined;
    return ocorrenciasNoDia(periodo.occurrences, data, semana.time_zone);
  };
  const periodoDoDia = naSemana(hoje) ? semana : complemento.hoje;
  const proximos = cobre(periodoDoDia, hoje)
    ? ocorrenciasNoDia(periodoDoDia.occurrences, hoje, semana.time_zone)
        .filter(({ fim }) => fim > agora)
        .slice(0, 3)
    : undefined;
  return {
    hoje,
    naSemana,
    proximos,
    fuso: semana.time_zone,
    limitado: periodoDoDia?.limited,
    disponivel: (data: DiaCivil) => naSemana(data) || cobre(complemento.mes, data),
    trechos,
    quantidade: (data: DiaCivil) => trechos(data)?.length,
  };
}
export type ResumoDaAgenda = ReturnType<typeof resumoDaAgenda>;

function primeiroDia(dia: DiaCivil) {
  return diaCivil(`${dia.slice(0, 7)}-01`);
}

export function mudarMes(dia: DiaCivil, passo: 1 | -1) {
  const inicio = primeiroDia(dia);
  const destino = primeiroDia(somarDias(inicio, passo === 1 ? 31 : -1));
  const limite = somarDias(primeiroDia(somarDias(destino, 31)), -1);
  return somarDias(destino, Math.min(Number(dia.slice(8)), Number(limite.slice(8))) - 1);
}

/** Semanas inteiras, com segunda à esquerda. A conta usa dias civis, sem o relógio local. */
export function diasDoMes(dia: DiaCivil) {
  const inicio = primeiroDia(dia);
  const segunda = inicioDaSemana(inicio);
  const ultimaSegunda = inicioDaSemana(somarDias(mudarMes(inicio, 1), -1));
  const dias: DiaCivil[] = [];
  for (let data = segunda; data <= ultimaSegunda; data = somarDias(data, 7)) {
    for (let i = 0; i < 7; i++) dias.push(somarDias(data, i));
  }
  return dias;
}

const fixos = new Map([
  ["01-01", "Confraternização Universal"],
  ["04-21", "Tiradentes"],
  ["05-01", "Dia do Trabalho"],
  ["09-07", "Independência do Brasil"],
  ["10-12", "Nossa Senhora Aparecida"],
  ["11-02", "Finados"],
  ["11-15", "Proclamação da República"],
  ["11-20", "Dia de Zumbi e da Consciência Negra"],
  ["12-25", "Natal"],
]);

/** Computus gregoriano de Meeus/Jones/Butcher, contado desde 1º de março. */
function sextaDaPaixao(ano: number) {
  const aureo = ano % 19;
  const seculo = Math.floor(ano / 100);
  const resto = ano % 100;
  const correcao = Math.floor((seculo - Math.floor((seculo + 8) / 25) + 1) / 3);
  const epacta = (19 * aureo + seculo - Math.floor(seculo / 4) - correcao + 15) % 30;
  const ajuste = (32 + 2 * (seculo % 4) + 2 * Math.floor(resto / 4) - epacta - (resto % 4)) % 7;
  const excecao = Math.floor((aureo + 11 * epacta + 22 * ajuste) / 451);
  return somarDias(
    diaCivil(`${String(ano).padStart(4, "0")}-03-01`),
    19 + epacta + ajuste - 7 * excecao,
  );
}

// Calendário nacional. Exclui pontos facultativos e feriados estaduais e municipais.
export function feriadoNacional(data: DiaCivil) {
  const ano = Number(data.slice(0, 4));
  const chave = data.slice(5);
  if (chave === "11-20" && ano < 2024) return undefined;
  if ((data.slice(5, 7) === "03" || data.slice(5, 7) === "04") && data === sextaDaPaixao(ano))
    return "Paixão de Cristo";
  return fixos.get(chave);
}
