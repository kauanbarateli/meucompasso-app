/**
 * Regras puras da repetição (MC18-03). Cada data parte da regra, nunca da anterior: um mês curto
 * não encurta os seguintes. O dia de hoje chega por parâmetro.
 */
import { type DiaCivil, somarDias } from "@app/base/tempo";
import { limitesDoMes, somarMeses } from "../dominio.ts";

export const FREQUENCIAS = ["semanal", "mensal", "anual"] as const;
export type Frequencia = (typeof FREQUENCIAS)[number];
export const ROTULOS_DAS_FREQUENCIAS: Readonly<Record<Frequencia, string>> = {
  semanal: "Toda semana",
  mensal: "Todo mês",
  anual: "Todo ano",
};

/** Quantos meses à frente as ocorrências são geradas. */
export const MESES_A_FRENTE = 12;

export interface Regra {
  frequencia: Frequencia;
  /** A primeira data. */
  inicio: DiaCivil;
  /** O dia original, como 31: cada mês calcula o seu. */
  diaDoMes: number;
  /** A última data que ainda pode existir. */
  ate: DiaCivil | null;
}

/** O dia no mês, ou o último dele quando o mês é mais curto. */
export function noMes(mes: string, dia: number): DiaCivil {
  const ultimo = Number(limitesDoMes(mes).ate.slice(8));
  return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, "0")}` as DiaCivil;
}

function dataDeNumero({ frequencia, inicio, diaDoMes }: Regra, numero: number): DiaCivil {
  if (frequencia === "semanal") return somarDias(inicio, numero * 7);
  const passo = frequencia === "mensal" ? numero : numero * 12;
  return noMes(somarMeses(inicio.slice(0, 7), passo), diaDoMes);
}

/** As datas da regra até o limite, inclusive. */
export function datasDaRegra(regra: Regra, limite: DiaCivil): DiaCivil[] {
  const fim = regra.ate && regra.ate < limite ? regra.ate : limite;
  const datas: DiaCivil[] = [];
  for (let numero = 0; ; numero++) {
    const data = dataDeNumero(regra, numero);
    if (data > fim) return datas;
    datas.push(data);
  }
}

/** O último dia para o qual se gera, contado de hoje. */
export const horizonte = (hoje: DiaCivil) =>
  noMes(somarMeses(hoje.slice(0, 7), MESES_A_FRENTE), Number(hoje.slice(8)));

/**
 * O pedaço do calendário que uma ocorrência ocupa: o mês, o ano ou a semana (pela segunda-feira).
 * Há no máximo uma ocorrência por regra e período.
 */
export function periodoDe(frequencia: Frequencia, dia: DiaCivil): string {
  if (frequencia === "mensal") return dia.slice(0, 7);
  if (frequencia === "anual") return dia.slice(0, 4);
  const desdeSegunda = (new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7;
  return somarDias(dia, -desdeSegunda);
}

/**
 * Quando olhar de novo para estender o horizonte: no começo do mês seguinte. Nulo: a regra acaba
 * antes do horizonte, e não há mais o que gerar.
 */
export function proximaGeracao(regra: Regra, hoje: DiaCivil): DiaCivil | null {
  if (regra.ate && regra.ate <= horizonte(hoje)) return null;
  return `${somarMeses(hoje.slice(0, 7), 1)}-01` as DiaCivil;
}
