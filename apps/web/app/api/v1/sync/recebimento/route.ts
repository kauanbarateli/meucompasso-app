import { api } from "../../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

export const POST = (pedido: Request) => api().tratar(pedido);
