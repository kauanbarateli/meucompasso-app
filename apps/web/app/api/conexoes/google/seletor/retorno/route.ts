import { montagem } from "../../../../../../servidor/montagem.ts";

export async function GET(pedido: Request) {
  return montagem().rotasDeConexao.retornoSeletorDrive(pedido);
}
