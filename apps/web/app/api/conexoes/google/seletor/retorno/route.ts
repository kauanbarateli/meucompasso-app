import { montagem } from "../../../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

export async function GET(pedido: Request) {
  return montagem().rotasDeConexao.retornoSeletorDrive(pedido);
}
