/**
 * Antes de cada página: põe os cabeçalhos de segurança (`servidor/cabecalhos.ts`), renova a
 * sessão e devolve o cookie. A página pintada no servidor não consegue mandar cookie, e quem só
 * abre o app não faz outro pedido que o faça: sem isto, a sessão renovava no banco e o
 * navegador a descartava no trigésimo dia.
 */

import { randomBytes } from "node:crypto";
import { instante } from "@app/base/tempo";
import { temCookieDeSessao } from "@app/servidor/identidade";
import { NextResponse } from "next/server";
import { versaoDe } from "./legal/textos.ts";
import { cabecalhosDeSeguranca, politicaDeConteudo } from "./servidor/cabecalhos.ts";
import { montagem } from "./servidor/montagem.ts";

/**
 * Endereço que não existe, para a página 404 da casca se desenhar sem o que veio no pedido: o
 * Next repete na resposta o endereço que ele desenha.
 */
const NAO_ENCONTRADA = "/nao-encontrada";

/** Debaixo de um texto só existem os números das versões publicadas. */
function versaoInexistente(caminho: string): boolean {
  const achado = /^\/(privacidade|termos)\/(.+?)\/?$/.exec(caminho);
  return !!achado && !versaoDe(achado[1] as "privacidade" | "termos", achado[2] as string);
}

export async function proxy(pedido: Request): Promise<Response> {
  const { pathname } = new URL(pedido.url);
  const numero = randomBytes(16).toString("base64");
  const politica = politicaDeConteudo(numero, process.env);
  // Vão também no pedido: é dele que o Next tira o número para os próprios trechos.
  const cabecalhos = new Headers(pedido.headers);
  cabecalhos.set("x-nonce", numero);
  cabecalhos.set("content-security-policy", politica);
  const request = { headers: cabecalhos };
  const inexistente = versaoInexistente(pathname);
  const resposta = inexistente
    ? NextResponse.rewrite(new URL(NAO_ENCONTRADA, pedido.url), { request })
    : NextResponse.next({ request });
  resposta.headers.set("content-security-policy", politica);
  for (const [nome, valor] of cabecalhosDeSeguranca(process.env)) resposta.headers.set(nome, valor);
  // Endereço com ponto é arquivo ou não existe, fora os dos dois textos: não há o que renovar.
  if (inexistente || (pathname.includes(".") && !/^\/(privacidade|termos)\//.test(pathname))) {
    return resposta;
  }
  const cookie = pedido.headers.get("cookie");
  // Sem sessão não há o que renovar, e o banco não é acordado.
  if (!temCookieDeSessao(cookie)) return resposta;
  resposta.headers.set("cache-control", "private, no-store");
  try {
    const sessao = await montagem().identidade.sessaoDe(
      new Request(pedido.url, { headers: { cookie } }),
      instante(new Date().toISOString()),
    );
    for (const renovado of sessao?.cabecalhos?.getSetCookie() ?? []) {
      resposta.headers.append("set-cookie", renovado);
    }
  } catch {
    // Serviço fora do ar: quem diz é a página, e a sessão fica como está.
  }
  return resposta;
}

/**
 * As páginas, e o que mais não é da API: endereço com ponto que não existe também desenha uma.
 * `/api` e `/oauth` mandam os próprios cabeçalhos; com os daqui, sairiam duas políticas.
 */
export const config = {
  matcher: [
    "/((?!api/|oauth/|_next/|simulacao-conexoes/).*)",
    "/privacidade/:resto*",
    "/termos/:resto*",
  ],
};
