import { respostaAparencia } from "@app/conta/contrato";

/** Só escolhas: não leva titular, sessão nem qualquer identificador. */
export function lerCookieDeAparencia(valor: string | undefined) {
  const partes = valor?.split(".");
  if (partes?.length !== 3) return null;
  const [theme, transparencia, movimento] = partes;
  if (
    (theme !== "sistema" && theme !== "claro" && theme !== "grafite") ||
    (transparencia !== "vidro" && transparencia !== "solida") ||
    (movimento !== "normal" && movimento !== "reduzida")
  )
    return null;
  return {
    theme,
    transparency: transparencia === "vidro",
    reduce_motion: movimento === "reduzida",
  };
}

export function cookieDeAparencia(valor: unknown, seguro: boolean): string | null {
  const resultado = respostaAparencia.safeParse(valor);
  if (!resultado.success) return null;
  const { theme, transparency, reduce_motion } = resultado.data;
  const conteudo = [
    theme,
    transparency ? "vidro" : "solida",
    reduce_motion ? "reduzida" : "normal",
  ].join(".");
  return `aparencia=${conteudo}; Path=/; SameSite=Lax; HttpOnly; Max-Age=31536000${seguro ? "; Secure" : ""}`;
}

export function comCookieDeAparencia(
  resposta: Response,
  valor: unknown,
  pedido: Request,
): Response {
  const cookie = cookieDeAparencia(valor, new URL(pedido.url).protocol === "https:");
  if (!cookie) return resposta;
  const headers = new Headers(resposta.headers);
  headers.append("set-cookie", cookie);
  return new Response(resposta.body, {
    status: resposta.status,
    statusText: resposta.statusText,
    headers,
  });
}
