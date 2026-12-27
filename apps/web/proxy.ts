/** Políticas de página são criadas aqui; cabeçalhos externos nunca autorizam a pintura. */
import { randomBytes } from "node:crypto";
import { instante } from "@app/base/tempo";
import { temCookieDeSessao } from "@app/servidor/identidade";
import { NextResponse } from "next/server";
import { versaoDe } from "./legal/textos.ts";
import { cabecalhosDeSeguranca, politicaDeConteudo } from "./servidor/cabecalhos.ts";
import { cofreLiberado, montagem } from "./servidor/montagem.ts";

const NAO_ENCONTRADA = "/nao-encontrada";

function versaoInexistente(caminho: string): boolean {
  const achado = /^\/(privacidade|termos)\/(.+?)\/?$/.exec(caminho);
  return !!achado && !versaoDe(achado[1] as "privacidade" | "termos", achado[2] as string);
}

function paginaDoCofre(cabecalhos: Headers) {
  const nonce = randomBytes(18).toString("base64");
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
  cabecalhos.set("x-nonce", nonce);
  cabecalhos.set("x-cofre-nonce", nonce);
  cabecalhos.set("content-security-policy", politica);
  const resposta = NextResponse.next({ request: { headers: cabecalhos } });
  resposta.headers.set("content-security-policy", politica);
  resposta.headers.set("cache-control", "private, no-store");
  resposta.headers.set("x-robots-tag", "noindex, nofollow");
  for (const [nome, valor] of cabecalhosDeSeguranca(process.env)) resposta.headers.set(nome, valor);
  return resposta;
}

export async function proxy(pedido: Request): Promise<Response> {
  const cabecalhos = new Headers(pedido.headers);
  for (const nome of [
    "content-security-policy",
    "content-security-policy-report-only",
    "x-nonce",
    "x-cofre-nonce",
  ])
    cabecalhos.delete(nome);
  const { pathname } = new URL(pedido.url);
  // Rotas próprias não recebem outra política, mas os cabeçalhos forjados são retirados.
  if (/^\/(?:api|oauth|_next|simulacao-conexoes)(?:\/|$)/.test(pathname)) {
    return NextResponse.next({ request: { headers: cabecalhos } });
  }
  const numero = randomBytes(16).toString("base64");
  const politica = politicaDeConteudo(numero, process.env);
  cabecalhos.set("x-nonce", numero);
  cabecalhos.set("content-security-policy", politica);
  const request = { headers: cabecalhos };
  const inexistente = versaoInexistente(pathname);
  const resposta = inexistente
    ? NextResponse.rewrite(new URL(NAO_ENCONTRADA, pedido.url), { request })
    : NextResponse.next({ request });
  resposta.headers.set("content-security-policy", politica);
  for (const [nome, valor] of cabecalhosDeSeguranca(process.env)) resposta.headers.set(nome, valor);
  if (inexistente || (pathname.includes(".") && !/^\/(privacidade|termos)\//.test(pathname))) {
    return resposta;
  }
  const cookie = pedido.headers.get("cookie");
  if (!temCookieDeSessao(cookie)) return resposta;
  resposta.headers.set("cache-control", "private, no-store");
  try {
    const sessao = await montagem().identidade.sessaoDe(
      new Request(pedido.url, { headers: { cookie } }),
      instante(new Date().toISOString()),
    );
    if (pathname === "/cofre" && sessao && cofreLiberado(sessao.titular)) {
      return paginaDoCofre(cabecalhos);
    }
  } catch {
    // A página informa a indisponibilidade; não se emite cookie em leitura atrasada.
  }
  return resposta;
}

export const config = {
  matcher: [
    "/((?!api/|oauth/|_next/|simulacao-conexoes/).*)",
    "/privacidade/:resto*",
    "/termos/:resto*",
    { source: "/:caminho*", has: [{ type: "header", key: "content-security-policy" }] },
    { source: "/:caminho*", has: [{ type: "header", key: "content-security-policy-report-only" }] },
    { source: "/:caminho*", has: [{ type: "header", key: "x-nonce" }] },
    { source: "/:caminho*", has: [{ type: "header", key: "x-cofre-nonce" }] },
  ],
};
