import { montagem } from "../../../../../servidor/montagem.ts";

export async function POST(pedido: Request, rota: { params: Promise<{ servico: string }> }) {
  return montagem().rotasDeConexao.autorizar(pedido, (await rota.params).servico);
}
