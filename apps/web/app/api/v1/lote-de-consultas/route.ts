import { api } from "../../../../servidor/montagem.ts";

/** Várias consultas num pedido só (ADR 0134). */
export async function POST(pedido: Request) {
  return api().tratar(pedido);
}
