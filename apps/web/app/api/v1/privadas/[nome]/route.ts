import { api } from "../../../../../servidor/montagem.ts";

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
