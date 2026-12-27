import { api } from "../../../../../servidor/montagem.ts";

export const POST = (pedido: Request) => api().tratar(pedido);
