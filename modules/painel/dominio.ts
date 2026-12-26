import { type Fuso, type Instante, paredeDe } from "@app/base/tempo";

/** Usa exclusivamente o instante corrigido e o fuso fornecidos pela casca. */
export function montarCabecalho({
  agora,
  fuso,
  nome,
}: {
  agora: Instante;
  fuso: Fuso;
  nome: string;
}) {
  const hora = Number(paredeDe(agora, fuso).slice(11, 13));
  const periodo =
    hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
  const primeiroNome = nome.trim().split(/\s+/)[0];
  const saudacao = `${periodo}${primeiroNome ? `, ${primeiroNome}` : ""}.`;
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(agora));
  return { saudacao, data };
}
