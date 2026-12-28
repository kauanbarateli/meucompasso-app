/** Armazém e transporte em memória: os simuladores das duas portas do motor. */

import { estadoVazio, transacaoSobre } from "./armazem.ts";
import type { Armazem, Transporte } from "./motor.ts";
import type { ServidorEmMemoria } from "./servidor.ts";

export interface OpcoesDoArmazem {
  /** Lançar aqui é a queda antes de gravar: a transação inteira se perde. */
  antesDeGravar?: () => void;
}

export function armazemEmMemoria(titular: string, opcoes: OpcoesDoArmazem = {}): Armazem {
  let gravado = estadoVazio();
  return {
    titular,
    async transacao(trabalho) {
      const rascunho = structuredClone(gravado);
      const resultado = trabalho(transacaoSobre(rascunho));
      opcoes.antesDeGravar?.();
      gravado = rascunho;
      return structuredClone(resultado);
    },
  };
}

export function transporteEmMemoria(
  servidor: ServidorEmMemoria,
  token: string,
  titular: string,
): Transporte {
  return {
    titular,
    enviar: async (pedido) => structuredClone(servidor.enviar(token, structuredClone(pedido))),
    receber: async (pedido) => structuredClone(servidor.receber(token, structuredClone(pedido))),
  };
}
