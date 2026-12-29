import { api } from "../../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

const tratar = (pedido: Request) => api().tratar(pedido);

export {
  tratar as GET,
  tratar as POST,
  tratar as PUT,
  tratar as PATCH,
  tratar as DELETE,
  tratar as HEAD,
  tratar as OPTIONS,
};
