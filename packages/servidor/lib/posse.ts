/**
 * A posse do trabalho, para quem faz lá fora algo que não se desfaz. Fica fora do contrato dos
 * módulos enquanto ele é um só a precisar.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { Alvo, Ler } from "../modulo.ts";

export interface PosseDoTrabalho {
  titular: Id;
  /** O trabalho na fila. */
  id: Id;
  /** Muda a cada tomada e a cada desfecho: versão diferente é posse de outro. */
  versao: number;
  venceEm: Instante;
}

/** `preparar` que recebe, além do que o contrato dá, a posse com que foi chamado. */
export interface RecebeAPosse<Preparado> {
  preparar?(alvo: Alvo, ler: Ler, posse?: PosseDoTrabalho): Promise<Preparado>;
}
