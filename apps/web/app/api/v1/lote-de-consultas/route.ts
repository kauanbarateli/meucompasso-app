import { api } from "../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

/** Várias consultas num pedido só (ADR 0134). */
export async function POST(pedido: Request) {
  return api().tratar(pedido);
}
