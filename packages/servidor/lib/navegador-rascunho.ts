import { createHash, randomBytes } from "node:crypto";

export const COOKIE_DO_NAVEGADOR = "__Host-draft_browser";
const FORMATO = /^[A-Za-z0-9_-]{43}$/;

/** O cookie é um número aleatório independente de qualquer conta. */
export function navegadorDoCookie(cabecalho: string | null): string | null {
  const partes = (cabecalho ?? "").split(";").map((parte) => parte.trim());
  const encontrados = partes.filter((parte) => parte.startsWith(`${COOKIE_DO_NAVEGADOR}=`));
  if (encontrados.length !== 1) return null;
  const valor = encontrados[0]?.slice(COOKIE_DO_NAVEGADOR.length + 1) ?? "";
  return FORMATO.test(valor) ? valor : null;
}

export const novoNavegador = () => randomBytes(32).toString("base64url");
/** O resumo antigo é reconhecido só para preservar chaves já emitidas. */
export const resumoAntigoDoNavegador = (valor: string) =>
  createHash("sha256").update(valor).digest("base64url");
export const resumoDoNavegador = (valor: string, titular: string) =>
  createHash("sha256").update(titular).update("\0").update(valor).digest("base64url");
export const cookieDoNavegador = (valor: string) =>
  `${COOKIE_DO_NAVEGADOR}=${valor}; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`;
