/**
 * O que um trabalho deixou pela metade quando a fila desiste dele. Fica fora do contrato dos
 * módulos enquanto ele é um só a precisar.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { Banco } from "../banco.ts";
import type { Alvo, Contexto, LeitorDeConta, Trabalho } from "../modulo.ts";

export interface Desistencia {
  /**
   * A fila desistiu: na mesma transação que marca o trabalho como falho, no papel do titular. Só
   * grava no banco; se falhar, o trabalho também não é marcado.
   */
  desistir?(contexto: Contexto, alvo: Alvo): Promise<void>;
}

export type TrabalhoComDesistencia<Preparado = unknown> = Trabalho<Preparado> & Desistencia;

export type TrabalhoComCompensacao<Preparado = unknown> = Trabalho<Preparado> & {
  /** Trata um efeito da preparação quando ela não chegou a ser gravada. Fora da transação. */
  compensarPreparacao?(
    dados: { banco: Pick<Banco, "comoPessoa">; conta: LeitorDeConta; titular: Id; agora: Instante },
    preparado: Preparado,
  ): Promise<void>;
};
