/**
 * O que um trabalho deixou pela metade quando a fila desiste dele. Fica fora do contrato dos
 * módulos enquanto ele é um só a precisar.
 */
import type { Alvo, Contexto, Trabalho } from "../modulo.ts";

export interface Desistencia {
  /**
   * A fila desistiu: na mesma transação que marca o trabalho como falho, no papel do titular. Só
   * grava no banco; se falhar, o trabalho também não é marcado.
   */
  desistir?(contexto: Contexto, alvo: Alvo): Promise<void>;
}

export type TrabalhoComDesistencia<Preparado = unknown> = Trabalho<Preparado> & Desistencia;
