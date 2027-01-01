/** Como a pessoa lê um mês, um dia e a situação de uma conta a pagar. */
import { type DiaCivil, somarDias } from "@app/base/tempo";
import { diasEntre, vencida } from "../dominio.ts";

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

export const nomeDoMes = (mes: string) => MESES[Number(mes.slice(5, 7)) - 1] ?? "";
export const mesComAno = (mes: string) => {
  const nome = nomeDoMes(mes);
  return `${nome.slice(0, 1).toUpperCase()}${nome.slice(1)} de ${mes.slice(0, 4)}`;
};
/** Só avisa quando o vencimento fica fora do mês que a pessoa acompanha. */
export function contaEmOutroMes(vencimento: string, referencia: string | null | undefined) {
  const mes = vencimento.slice(0, 7);
  if (!referencia || mes === referencia.slice(0, 7) || !nomeDoMes(mes)) return null;
  return { mes, texto: `Conta salva em ${nomeDoMes(mes)} de ${mes.slice(0, 4)}.` };
}

/** "31 de dezembro de 2026". */
export const dataPorExtenso = (dia: string) =>
  `${Number(dia.slice(8, 10))} de ${nomeDoMes(dia)} de ${dia.slice(0, 4)}`;
export const mesAbreviado = (dia: string) => nomeDoMes(dia).slice(0, 3);
export const diaDoMes = (dia: string) => Number(dia.slice(8, 10));

const comAno = (dia: string, hoje: string) =>
  dia.slice(0, 4) === hoje.slice(0, 4) ? "" : ` ${dia.slice(0, 4)}`;
const amanha = (hoje: string) => somarDias(hoje as DiaCivil, 1);

/** "Hoje", "Amanhã" ou "18 mar". */
export function diaCurto(dia: string, hoje: string): string {
  if (dia === hoje) return "Hoje";
  if (dia === amanha(hoje)) return "Amanhã";
  return `${diaDoMes(dia)} ${mesAbreviado(dia)}${comAno(dia, hoje)}`;
}

interface Situavel {
  vencimento: string;
  pagaEm: string | null;
  horaDoAviso: string | null;
}

/** A segunda linha de uma conta. Vencida e paga vêm em palavra, e não só em cor. */
export function situacao(conta: Situavel, hoje: string, receber = false) {
  if (conta.pagaEm) {
    const quando = diaCurto(conta.pagaEm, hoje);
    const feito = receber ? "Recebido" : "Paga";
    return {
      tom: "paga",
      texto: `${feito} ${quando === "Hoje" ? "hoje" : `em ${quando}`}`,
    } as const;
  }
  const lida = { vencimento: conta.vencimento as DiaCivil, pagaEm: null };
  if (vencida(lida, hoje as DiaCivil)) {
    const dias = diasEntre(lida.vencimento, hoje as DiaCivil);
    const atraso = receber ? "Atrasado" : "Vencida";
    return {
      tom: "vencida",
      texto: `${atraso} há ${dias} ${dias === 1 ? "dia" : "dias"}`,
    } as const;
  }
  return {
    tom: conta.vencimento === hoje ? ("hoje" as const) : ("adiante" as const),
    texto: receber
      ? `Previsto para ${diaCurto(conta.vencimento, hoje).toLowerCase()}`
      : conta.horaDoAviso
        ? `${diaCurto(conta.vencimento, hoje)} às ${conta.horaDoAviso}`
        : "Sem aviso",
  };
}

/** "Vence hoje, 16 de março", "Vence em 18 de março" ou "Venceu em 10 de março". */
export function vencimentoPorExtenso(dia: string, hoje: string, receber = false): string {
  const data = `${diaDoMes(dia)} de ${nomeDoMes(dia)}${comAno(dia, hoje).replace(" ", " de ")}`;
  if (receber) return `Previsto para ${data}`;
  if (dia === hoje) return `Vence hoje, ${data}`;
  if (dia === amanha(hoje)) return `Vence amanhã, ${data}`;
  return `${dia < hoje ? "Venceu" : "Vence"} em ${data}`;
}
