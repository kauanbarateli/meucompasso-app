/** O servidor MCP dos agentes de fora (MC26-01, ADR 0125). */
import { montagem } from "../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

const tratar = (pedido: Request) => montagem().agentes(pedido);

export const GET = tratar;
export const POST = tratar;
export const DELETE = tratar;
