/**
 * Comando que o módulo recusa pelo momento, e não pelos valores: a pessoa recebe recibo, com
 * código próprio. Fica fora do contrato dos módulos enquanto ele é um só a precisar.
 */
import type { Id } from "@app/base/identificadores";
import type { Comando, Contexto } from "../modulo.ts";

export interface Impedimento {
  code: string;
  message: string;
}

export interface ComandoComImpedimento extends Comando {
  /** Com o registro já lido, na mesma transação. Nulo: pode. */
  impedimento?(contexto: Contexto, id: Id): Promise<Impedimento | null>;
}
