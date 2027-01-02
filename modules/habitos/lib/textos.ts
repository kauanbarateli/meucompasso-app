/** Como a tela escreve dias, metas e sequências. */
import type { DiaCivil } from "@app/base/tempo";
import type { NomeIcone } from "@app/ui";
import { diaDaSemana, type IconeDoHabito, type Sequencia, temODia } from "../dominio.ts";

// O dia civil não tem fuso: escrevê-lo em UTC devolve o mesmo dia.
const escrever = (opcoes: Intl.DateTimeFormatOptions) => {
  const formato = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", ...opcoes });
  return (dia: DiaCivil) => formato.format(new Date(`${dia}T00:00:00Z`));
};
export const diaEMes = escrever({ day: "numeric", month: "long" });
const diaPorExtenso = escrever({ weekday: "long", day: "numeric", month: "long" });
const mesEAno = escrever({ month: "long", year: "numeric" });

const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

export const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"] as const;
export const DIAS_POR_EXTENSO = [
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
  "Domingo",
] as const;
export const INICIAIS = ["S", "T", "Q", "Q", "S", "S", "D"] as const;
export const nomeDoDia = (dia: DiaCivil) => diaPorExtenso(dia);
export const numeroDoDia = (dia: DiaCivil) => Number(dia.slice(8));
export const nomeDoMes = (dia: DiaCivil) => maiuscula(mesEAno(dia));
export const diaAbreviado = (dia: DiaCivil) => DIAS[diaDaSemana(dia)] ?? "";

/** "15 a 21 de março", ou "30 de março a 5 de abril" quando a semana vira o mês. */
export function intervaloDaSemana(dias: readonly DiaCivil[]) {
  const primeiro = dias[0] as DiaCivil;
  const ultimo = dias[dias.length - 1] as DiaCivil;
  const mesmoMes = primeiro.slice(0, 7) === ultimo.slice(0, 7);
  return `${mesmoMes ? numeroDoDia(primeiro) : diaEMes(primeiro)} a ${diaEMes(ultimo)}`;
}

export const vezesPorSemana = (vezes: number) =>
  vezes === 1 ? "1 vez por semana" : `${vezes} vezes por semana`;

/** A meta dita por inteiro: a quantidade, ou os dias escolhidos pelo nome. */
export const metaDita = ({ meta, escolhidos }: { meta: number; escolhidos: number }) =>
  escolhidos
    ? `Dias: ${DIAS_POR_EXTENSO.filter((_, posicao) => temODia(escolhidos, posicao))
        .join(", ")
        .toLowerCase()}`
    : vezesPorSemana(meta);

export const registros = (quantos: number) =>
  quantos === 1 ? "1 registro" : `${quantos} registros`;

export const comecaEm = (dia: DiaCivil) => `Começa em ${diaEMes(dia)}`;

export function textoDaSequencia({ primeiraSemana, semanas }: Sequencia) {
  if (primeiraSemana) return "Primeira semana";
  if (!semanas) return "Sem sequência";
  return semanas === 1 ? "1 semana" : `${semanas} semanas`;
}

export const ICONE: Record<IconeDoHabito, { desenho: NomeIcone; rotulo: string }> = {
  target: { desenho: "alvo", rotulo: "Alvo" },
  steps: { desenho: "pegadas", rotulo: "Passos" },
  book: { desenho: "livro", rotulo: "Livro" },
  graduation: { desenho: "capelo", rotulo: "Formatura" },
  sprout: { desenho: "broto", rotulo: "Broto" },
  flame: { desenho: "chama", rotulo: "Chama" },
};
