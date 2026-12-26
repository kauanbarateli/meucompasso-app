/**
 * Antes de cada página: renova a sessão e devolve o cookie. A página pintada no servidor não
 * consegue mandar cookie, e quem só abre o app não faz outro pedido que o faça: sem isto, a
 * sessão renovava no banco e o navegador a descartava no trigésimo dia.
 */
import { instante } from "@app/base/tempo";
import { temCookieDeSessao } from "@app/servidor/identidade";
import { NextResponse } from "next/server";
import { versaoDe } from "./legal/textos.ts";
import { cofreLiberado, montagem } from "./servidor/montagem.ts";

/**
 * Endereço que não existe, para a página 404 da casca se desenhar sem o que veio no pedido: o
 * Next repete na resposta o endereço que ele desenha.
 */
const NAO_ENCONTRADA = "/nao-encontrada";

function paginaDoCofre(cabecalhos: Headers) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64");
  const politica = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    "worker-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  // O Next lê a política no pedido para aplicar o nonce aos scripts da página.
  cabecalhos.set("content-security-policy", politica);
  const resposta = NextResponse.next({ request: { headers: cabecalhos } });
  resposta.headers.set("content-security-policy", politica);
  resposta.headers.set("cache-control", "private, no-store");
  resposta.headers.set("x-robots-tag", "noindex, nofollow");
  return resposta;
}

/** Debaixo de um texto só existem os números das versões publicadas. */
function versaoInexistente(caminho: string): boolean {
  const achado = /^\/(privacidade|termos)\/(.+?)\/?$/.exec(caminho);
  return !!achado && !versaoDe(achado[1] as "privacidade" | "termos", achado[2] as string);
}

export async function proxy(pedido: Request): Promise<Response> {
  const { pathname } = new URL(pedido.url);
  // Só esta passagem pode fornecer a política usada para autorizar a pintura do Cofre.
  const trouxePolitica =
    pedido.headers.has("content-security-policy") ||
    pedido.headers.has("content-security-policy-report-only");
  const cabecalhos = trouxePolitica ? new Headers(pedido.headers) : null;
  cabecalhos?.delete("content-security-policy");
  cabecalhos?.delete("content-security-policy-report-only");
  const pedidoLimpo = cabecalhos ? { request: { headers: cabecalhos } } : undefined;
  if (versaoInexistente(pathname)) {
    return NextResponse.rewrite(new URL(NAO_ENCONTRADA, pedido.url), pedidoLimpo);
  }
  const reserva = NextResponse.next(pedidoLimpo);
  const texto = /^\/(?:privacidade|termos)(?:\/|$)/.test(pathname);
  if (!texto && (/^\/(?:api|oauth|_next)\//.test(pathname) || pathname.includes(".")))
    return reserva;

  const cofre = pathname === "/cofre";
  const cookie = pedido.headers.get("cookie");
  // Sem sessão não há o que renovar, e o banco não é acordado.
  if (!temCookieDeSessao(cookie)) return reserva;
  reserva.headers.set("cache-control", "private, no-store");
  try {
    const sessao = await montagem().identidade.sessaoDe(
      new Request(pedido.url, { headers: { cookie } }),
      instante(new Date().toISOString()),
    );
    const resposta =
      cofre && sessao && cofreLiberado(sessao.titular)
        ? paginaDoCofre(cabecalhos ?? new Headers(pedido.headers))
        : reserva;
    for (const renovado of sessao?.cabecalhos?.getSetCookie() ?? []) {
      resposta.headers.append("set-cookie", renovado);
    }
    return resposta;
  } catch {
    // Serviço fora do ar: quem diz é a página, e a sessão fica como está.
  }
  return reserva;
}

/** A política recebida é removida até nos caminhos que não renovam a sessão. */
export const config = {
  matcher: [
    "/((?!api/|oauth/|_next/|.*\\..*).*)",
    "/privacidade/:resto*",
    "/termos/:resto*",
    { source: "/:caminho*", has: [{ type: "header", key: "content-security-policy" }] },
    { source: "/:caminho*", has: [{ type: "header", key: "content-security-policy-report-only" }] },
  ],
};
