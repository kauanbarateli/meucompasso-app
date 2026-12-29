/** O formato abaixo pertence ao simulador; a integração real ainda não foi medida. */
import { createHmac, timingSafeEqual } from "node:crypto";

export interface AvisoClickUp {
  evento: string;
  tarefa: string;
  sequencia: number;
}

/** Não interpreta bytes até conferir a assinatura recebida para este canal. */
export function conferirAvisoClickUp(
  bytes: Uint8Array,
  assinatura: string | null,
  segredo: Uint8Array,
): AvisoClickUp | null {
  if (!assinatura || !/^[0-9a-f]{64}$/.test(assinatura) || segredo.byteLength < 32) return null;
  const recebido = Buffer.from(assinatura, "hex");
  const esperado = createHmac("sha256", segredo).update(bytes).digest();
  if (recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) return null;
  try {
    const texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const dado: unknown = JSON.parse(texto);
    if (!dado || typeof dado !== "object" || Array.isArray(dado)) return null;
    const valor = dado as Record<string, unknown>;
    if (
      typeof valor.evento !== "string" ||
      !valor.evento ||
      valor.evento.length > 200 ||
      typeof valor.tarefa !== "string" ||
      !valor.tarefa ||
      valor.tarefa.length > 200 ||
      typeof valor.sequencia !== "number" ||
      !Number.isSafeInteger(valor.sequencia) ||
      valor.sequencia < 0
    )
      return null;
    return { evento: valor.evento, tarefa: valor.tarefa, sequencia: valor.sequencia };
  } catch {
    return null;
  }
}
