import { atenderAgendador } from "../../../servidor/montagem.ts";

/**
 * Menos que a posse de um trabalho, mesmo em plano maior. Muda junto com `reposicaoMs`, em
 * `packages/servidor/lib/limites.ts`: a fila para de tomar 15 s antes disto.
 */
export const maxDuration = 90;

export const POST = (pedido: Request) => atenderAgendador(pedido);
