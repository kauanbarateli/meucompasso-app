/**
 * Quem alcança uma operação, num lugar só: o pedido direto e o segundo comando que outro leva
 * junto perguntam aqui.
 */
import type { AcessoDaOperacao } from "../modulo.ts";

export interface QuemPede {
  doAplicativo: boolean;
  capacidades: "todas" | ReadonlySet<string>;
}

/** A operação reservada ao aplicativo não se alcança de fora. */
const reservadaAOutros = ({ doAplicativo }: QuemPede, acesso: AcessoDaOperacao) =>
  acesso.soNoAplicativo === true && !doAplicativo;

/** E, salvo a que diz a recusa, nem existe para quem é de fora. */
export const escondidaDeQuemPede = (quem: QuemPede, acesso: AcessoDaOperacao) =>
  reservadaAOutros(quem, acesso) && !acesso.recusaDita;

export function podeAlcancar(quem: QuemPede, acesso: AcessoDaOperacao): boolean {
  if (reservadaAOutros(quem, acesso)) return false;
  const capacidade = acesso.soNoAplicativo ? acesso.capacidadeDoAplicativo : acesso.capacidade;
  return !capacidade || quem.capacidades === "todas" || quem.capacidades.has(capacidade);
}
