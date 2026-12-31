import { montagem } from "../../../../../../servidor/montagem.ts";

export async function POST(pedido: Request) {
  return montagem().rotasDeConexao.abrirSeletorDrive(pedido);
}
