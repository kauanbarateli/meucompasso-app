/** Os identificadores calculados dos avisos deste aparelho: nem sorteio nem relógio. */
import { type Id, identificador } from "@app/base/identificadores";
import { sha256 } from "@app/base/sha256";

/**
 * O identificador do compromisso, igual ao do serviço (`compromissos.ts`), que aqui não se importa:
 * ele usa `node:crypto`. Há teste de paridade.
 */
export function itemDoCompromisso(chave: string): Id {
  const h = [...sha256(chave)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return identificador(
    `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`,
  );
}

/** O mesmo item e a mesma marca dão o mesmo aviso, também numa cópia antiga restaurada. */
export const idDoAviso = (item: string, marca: string) =>
  itemDoCompromisso(`aviso:${item}:${marca}`);
