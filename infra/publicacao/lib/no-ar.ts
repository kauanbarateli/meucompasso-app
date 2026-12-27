/** A pergunta "o que está no ar", feita um número limitado de vezes. */
import type { Hospedagem, Publicacao } from "./hospedagem.ts";

export interface Espera {
  vezes: number;
  intervaloMs: number;
}

/** Dois minutos: cobre a promoção que termina depois de o programa desistir. */
const PADRAO: Espera = { vezes: 12, intervaloMs: 10_000 };

export type NoAr = { sabe: true; publicacao: Publicacao | null } | { sabe: false; motivo: string };

/**
 * Para na primeira resposta clara. Com `esperada`, só para antes do fim se for ela: uma troca
 * pode terminar tarde. Vale a última tentativa.
 */
export async function consultar(
  hospedagem: Hospedagem,
  { vezes, intervaloMs }: Espera = PADRAO,
  esperada?: string,
): Promise<NoAr> {
  let resposta: NoAr = { sabe: false, motivo: "Não se perguntou." };
  for (let tentativa = 0; tentativa < vezes; tentativa += 1) {
    if (tentativa) await new Promise((pronto) => setTimeout(pronto, intervaloMs));
    try {
      const publicacao = await hospedagem.atual();
      resposta = { sabe: true, publicacao };
      if (esperada === undefined || publicacao?.versao === esperada) break;
    } catch (erro) {
      resposta = { sabe: false, motivo: (erro as Error).message };
    }
  }
  return resposta;
}
