import { montagem } from "../../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

export const GET = (pedido: Request) => montagem().apiDeExportacao(pedido);
export const POST = (pedido: Request) => montagem().apiDeExportacao(pedido);
