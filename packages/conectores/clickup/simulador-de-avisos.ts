/** Canal sintético sem rede: a chave pertence somente ao cenário que o criou. */
import { createHmac, randomBytes } from "node:crypto";
import type { AvisoClickUp } from "./avisos.ts";

export function criarCanalSimuladoClickUp() {
  let ativo = true;
  let segredo = randomBytes(32);
  return {
    segredo: () => new Uint8Array(segredo),
    suspender() {
      ativo = false;
    },
    saudavel: () => ativo,
    recriar() {
      segredo = randomBytes(32);
      ativo = true;
    },
    emitir(aviso: AvisoClickUp) {
      if (!ativo) return null;
      const bytes = new TextEncoder().encode(JSON.stringify(aviso));
      return { bytes, assinatura: createHmac("sha256", segredo).update(bytes).digest("hex") };
    },
  };
}

/** O identificador é fornecido pelo serviço; recriar é idempotente enquanto o canal estiver vivo. */
export function criarServicoDeAvisosSimulado() {
  const canais = new Map<string, ReturnType<typeof criarCanalSimuladoClickUp>>();
  return {
    async assegurar(id: string, sinal: AbortSignal) {
      sinal.throwIfAborted();
      let canal = canais.get(id);
      if (!canal) {
        canal = criarCanalSimuladoClickUp();
        canais.set(id, canal);
      }
      const recriado = !canal.saudavel();
      if (recriado) canal.recriar();
      return { segredo: canal.segredo(), recriado };
    },
    canal(id: string) {
      return canais.get(id) ?? null;
    },
  };
}
