import { montagem } from "../../../../../servidor/montagem.ts";

export async function GET(pedido: Request, rota: { params: Promise<{ servico: string }> }) {
  return montagem().rotasDeConexao.retorno(pedido, (await rota.params).servico);
}
