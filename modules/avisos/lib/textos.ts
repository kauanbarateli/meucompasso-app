/** Como a pessoa lê a hora de um aviso, no fuso da conta. */
import {
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  paredeDe,
  somarDias,
} from "@app/base/tempo";

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function quando(momento: string, fuso: string, agora: string): string {
  const regiao = fuso as Fuso;
  const [dia = "", hora = ""] = paredeDe(momento as Instante, regiao).split("T");
  const hoje = diaCivilDe(agora as Instante, regiao);
  if (dia === hoje) return `Hoje às ${hora}`;
  if (dia === somarDias(hoje, 1)) return `Amanhã às ${hora}`;
  if (dia === somarDias(hoje, -1)) return `Ontem às ${hora}`;
  const [ano, mes, numero] = diaCivil(dia).split("-");
  const doAno = ano === hoje.slice(0, 4) ? "" : ` ${ano}`;
  return `${Number(numero)} ${MESES[Number(mes) - 1]}${doAno} às ${hora}`;
}

/** Para o título de um item que saiu, ou que este pedido não pode ler. */
export const SEM_TITULO = "Item que não está mais disponível";
