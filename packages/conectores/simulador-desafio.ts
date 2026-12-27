/** Simulador sintético para provas: a resposta é pública e ele não protege produção. */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PortaDeDesafio } from "./desafio.ts";

const PRAZO = 5 * 60_000;

export function simularDesafio(segredo: string): PortaDeDesafio {
  if (!segredo) throw new Error("Falta o segredo do desafio simulado.");
  const assinar = (contexto: string, prazo: string, nonce: string) =>
    createHmac("sha256", segredo)
      .update("desafio-simulado/v1\0")
      .update(contexto)
      .update("\0")
      .update(prazo)
      .update("\0")
      .update(nonce)
      .digest("base64url");
  return {
    emitir(contexto, agora) {
      const prazo = String(agora + PRAZO);
      const nonce = randomBytes(16).toString("base64url");
      return {
        token: `${prazo}.${nonce}.${assinar(contexto, prazo, nonce)}`,
        pergunta: "Quanto é cinco mais três?",
      };
    },
    conferir(contexto, token, resposta, agora) {
      const partes = token.split(".");
      if (partes.length !== 3) return false;
      const [prazo, nonce, assinatura] = partes;
      if (!prazo || !nonce || !assinatura || !/^\d{1,16}$/.test(prazo)) return false;
      if (!/^[A-Za-z0-9_-]{22}$/.test(nonce) || !/^[A-Za-z0-9_-]{43}$/.test(assinatura))
        return false;
      const ate = Number(prazo);
      if (!Number.isSafeInteger(ate) || ate <= agora || ate > agora + PRAZO) return false;
      const esperada = Buffer.from(assinar(contexto, prazo, nonce));
      const recebida = Buffer.from(assinatura);
      return resposta.trim() === "8" && timingSafeEqual(esperada, recebida);
    },
  };
}
