/**
 * Antes de cada página: renova a sessão e devolve o cookie. A página pintada no servidor não
 * consegue mandar cookie, e quem só abre o app não faz outro pedido que o faça: sem isto, a
 * sessão renovava no banco e o navegador a descartava no trigésimo dia.
 */
import { instante } from "@app/base/tempo";
import { temCookieDeSessao } from "@app/servidor/identidade";
import { NextResponse } from "next/server";
import { versaoDe } from "./legal/textos.ts";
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
  if (versaoInexistente(new URL(pedido.url).pathname)) {
    return NextResponse.rewrite(new URL(NAO_ENCONTRADA, pedido.url));
  }
  const resposta = NextResponse.next();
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

/** As páginas. A API renova nas próprias respostas; arquivos não têm sessão. */
export const config = {
  // Os dois textos entram também com ponto no endereço, que a primeira regra deixa de fora.
  matcher: ["/((?!api/|oauth/|_next/|.*\\..*).*)", "/privacidade/:resto*", "/termos/:resto*"],
};
