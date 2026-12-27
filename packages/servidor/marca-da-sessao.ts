/**
 * Uma marca da sessão do navegador, para prender a ela o que só pode voltar nela. Muda quando
 * a pessoa sai e entra de novo, e não carrega o token. Nulo: não há cookie de sessão.
 */
import { createHash } from "node:crypto";
import { getSessionCookie } from "better-auth/cookies";

export function marcaDaSessao(pedido: Request): string | null {
  const cookie = getSessionCookie(pedido.headers);
  return cookie ? createHash("sha256").update(cookie).digest("base64url") : null;
}
