import { montagem } from "../../../../../servidor/montagem.ts";

/** Um aviso adiado pelo intervalo entre cargas é esperado aqui, depois da resposta. */
export const maxDuration = 210;

export async function POST(pedido: Request, contexto: { params: Promise<{ canal: string }> }) {
  return montagem().receberAvisoClickUp(pedido, (await contexto.params).canal);
}
