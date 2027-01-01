/**
 * O app instalado declara a própria versão e a do contrato da API, para o serviço dizer se
 * ainda se entendem. É compatibilidade, não segurança: quem quiser omite os cabeçalhos.
 */
import type { CodigoSemRecibo } from "./recusa.ts";

export interface VersoesMinimas {
  /** Três números separados por ponto. */
  app: string;
  /** O número de `sync/vN`. */
  contrato: number;
}

const APP = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const CONTRATO = /^[1-9]\d{0,5}$/;

export function abaixo(versao: string, minima: string) {
  const [a, b] = [versao, minima].map((texto) => texto.split(".").map(Number));
  // Parte a parte: como texto, 0.10.0 viria antes de 0.9.0.
  const diferenca = a?.map((parte, i) => parte - (b?.[i] ?? 0)).find((parte) => parte !== 0);
  return (diferenca ?? 0) < 0;
}

/** Nulo quando o pedido segue: sem os dois cabeçalhos, ou com versões aceitas. */
export function codigoPorVersao(pedido: Request, minimas: VersoesMinimas): CodigoSemRecibo | null {
  const app = pedido.headers.get("x-app-version");
  const contrato = pedido.headers.get("x-app-contract");
  if (app === null && contrato === null) return null;
  // Um cabeçalho só, ou ilegível, é defeito de quem envia: mandar atualizar não resolveria.
  if (app === null || contrato === null || !APP.test(app) || !CONTRATO.test(contrato)) {
    return "invalido";
  }
  const antigo = abaixo(app, minimas.app) || Number(contrato) < minimas.contrato;
  return antigo ? "app_desatualizado" : null;
}
