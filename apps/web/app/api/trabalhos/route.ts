import { atenderAgendador } from "../../../servidor/montagem.ts";

/**
 * Menos que a posse de um trabalho. A fila para de tomar em `reposicaoMs`
 * (`packages/servidor/lib/limites.ts`); o que foi tomado no fim ainda precisa caber, e o mais
 * demorado é a finalização de um arquivo, que vale a conferência inteira (120 s). Sobram 15 s.
 * As rotas que disparam a fila declaram o mesmo (`tests/duracao-das-rotas.test.ts`).
 */
export const maxDuration = 210;

export const POST = (pedido: Request) => atenderAgendador(pedido);
