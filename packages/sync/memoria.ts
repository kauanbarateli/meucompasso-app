/** Armazém e transporte em memória: os simuladores das duas portas do motor. */

import type { Armazem, Marcos, Pendencia, RegistroLocal, Transacao, Transporte } from "./motor.ts";
import type { ServidorEmMemoria } from "./servidor.ts";

interface Estado {
  copia: Record<string, RegistroLocal>;
  carga: Record<string, RegistroLocal>;
  fila: Pendencia[];
  marcos: Marcos;
}

function transacaoSobre(estado: Estado): Transacao {
  return {
    registro: (entityId) => estado.copia[entityId],
    registros: () => Object.values(estado.copia),
    gravar: (registro) => {
      estado.copia[registro.entity_id] = registro;
    },
    apagar: (entityId) => {
      delete estado.copia[entityId];
    },
    descartarCarga: () => {
      estado.carga = {};
    },
    gravarNaCarga: (registro) => {
      estado.carga[registro.entity_id] = registro;
    },
    apagarDaCarga: (entityId) => {
      delete estado.carga[entityId];
    },
    trocarCopiaPelaCarga: () => {
      estado.copia = estado.carga;
      estado.carga = {};
    },
    fila: () => [...estado.fila],
    enfileirar: (pendencia) => {
      estado.fila.push(pendencia);
    },
    atualizar: (pendencia) => {
      const posicao = estado.fila.findIndex(
        (outra) => outra.comando.operation_id === pendencia.comando.operation_id,
      );
      estado.fila[posicao] = pendencia;
    },
    retirar: (operationId) => {
      estado.fila = estado.fila.filter((outra) => outra.comando.operation_id !== operationId);
    },
    marcos: () => ({ ...estado.marcos }),
    marcar: (novos) => {
      Object.assign(estado.marcos, novos);
    },
  };
}

export interface OpcoesDoArmazem {
  /** Lançar aqui é a queda antes de gravar: a transação inteira se perde. */
  antesDeGravar?: () => void;
}

export function armazemEmMemoria(titular: string, opcoes: OpcoesDoArmazem = {}): Armazem {
  let gravado: Estado = {
    copia: {},
    carga: {},
    fila: [],
    marcos: { cursor: null, epoca: null, horaDoServidor: null, restaurando: false, paginas: 0 },
  };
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
