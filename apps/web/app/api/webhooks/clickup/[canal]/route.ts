import { montagem } from "../../../../../servidor/montagem.ts";

export async function POST(pedido: Request, contexto: { params: Promise<{ canal: string }> }) {
  return montagem().receberAvisoClickUp(pedido, (await contexto.params).canal);
}
