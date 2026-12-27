import { atenderAgendador } from "../../../servidor/montagem.ts";

/**
 * Menos que a posse de um trabalho. A fila para de tomar em `reposicaoMs`
 * (`packages/servidor/lib/limites.ts`); o que foi tomado no fim ainda precisa caber, e o mais
 * demorado é o download da cópia do Drive. Sobram 15 s. Mudou um dos três? Confira o teste.
 */
export const maxDuration = 180;

export const POST = (pedido: Request) => atenderAgendador(pedido);
