/**
 * `EMAIL_SEGREDO`: a cifra da fila e o resumo dos endereços. Versionado como `2:<segredo>,1:<segredo>`:
 * o primeiro grava, e os demais só leem, enquanto dura a troca. O erro não repete o que veio.
 */
export interface SegredoDoEmail {
  atual: number;
  /** O atual incluído, e primeiro. */
  porNumero: ReadonlyMap<number, string>;
}

/** Só vale sem envio de verdade: o que ele cifra não sai desta máquina. */
export const SEGREDO_DE_DESENVOLVIMENTO = "1:segredo-de-desenvolvimento-sem-envio-de-verdade";

export function lerSegredoDoEmail(texto: string): SegredoDoEmail {
  const porNumero = new Map<number, string>();
  for (const parte of texto.split(",")) {
    const [, numero = "", segredo = ""] = /^\s*([1-9]\d?):(\S{32,})\s*$/.exec(parte) ?? [];
    if (!segredo || porNumero.has(Number(numero))) {
      throw new Error("EMAIL_SEGREDO em formato inválido.");
    }
    porNumero.set(Number(numero), segredo);
  }
  return { atual: porNumero.keys().next().value as number, porNumero };
}

/** Exigido só quando há envio de verdade; o simulador tem o seu valor de desenvolvimento. */
export function segredoDoEmail(valor: string | undefined, { deVerdade }: { deVerdade: boolean }) {
  if (valor) return valor;
  if (deVerdade) throw new Error("Falta EMAIL_SEGREDO.");
  return SEGREDO_DE_DESENVOLVIMENTO;
}
