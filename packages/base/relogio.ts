import { type Instante, instante } from "./tempo.ts";

/** A base não lê o relógio do sistema. Cada aplicativo entrega o seu. */
export interface Relogio {
  agora(): Instante;
}

export interface RelogioControlado extends Relogio {
  avancar(milissegundos: number): void;
}

export function relogioControlado(partida: Instante): RelogioControlado {
  let atual = Date.parse(partida);
  return {
    agora: () => instante(new Date(atual).toISOString()),
    avancar(milissegundos) {
      atual += milissegundos;
    },
  };
}
