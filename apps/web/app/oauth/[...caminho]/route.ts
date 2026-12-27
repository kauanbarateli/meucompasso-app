import { instante } from "@app/base/tempo";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade, type Identidade } from "@app/servidor/identidade";
import { antesDoAceite } from "../../../servidor/aceite.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../../../servidor/aplicativos.ts";
import { CAMINHOS_DA_AUTORIZACAO } from "../../../servidor/oauth.ts";

let identidade: Identidade | undefined;
function obterIdentidade() {
  if (!identidade) {
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL });
    const segredo = process.env.SESSAO_SEGREDO;
    const origem = process.env.APP_ORIGEM;
    if (!segredo || !origem || !process.env.BANCO_SERVICO_URL)
      throw new Error("Falta configuração de identidade.");
    identidade = criarIdentidade({
      conexoes: banco.conexoes,
      segredo,
      origem,
      capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
    });
  }
  return identidade;
}

function tratar(pedido: Request) {
  const caminho = new URL(pedido.url).pathname;
  if (!(CAMINHOS_DA_AUTORIZACAO as readonly string[]).includes(caminho)) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  // A tela mostra nome e e-mail: com texto por aceitar, o aceite vem antes (ADR 0026).
  if (caminho === "/oauth/aceite") {
    return antesDoAceite(pedido).then((antes) => antes ?? obterIdentidade().tratarAceite(pedido));
  }
  if (caminho === "/oauth/entrada") return obterIdentidade().tratarEntrada(pedido);
  if (
    (caminho === "/oauth/oauth2/authorize" && pedido.method !== "GET") ||
    (caminho === "/oauth/oauth2/token" && pedido.method !== "POST") ||
    (caminho === "/oauth/.well-known/oauth-authorization-server" && pedido.method !== "GET")
  )
    return Promise.resolve(new Response(null, { status: 404 }));
  if (caminho === "/oauth/.well-known/oauth-authorization-server") {
    return obterIdentidade()
      .tratarAutorizacao(pedido, instante(new Date().toISOString()))
      .then(async (resposta) => {
        if (!resposta.ok) return resposta;
        const metadados = (await resposta.json()) as Record<string, unknown>;
        for (const nome of Object.keys(metadados)) {
          if (
            (nome.endsWith("_endpoint") &&
              !["authorization_endpoint", "token_endpoint"].includes(nome)) ||
            nome === "jwks_uri"
          )
            delete metadados[nome];
        }
        return Response.json(metadados, { status: resposta.status, headers: resposta.headers });
      });
  }
  return obterIdentidade().tratarAutorizacao(pedido, instante(new Date().toISOString()));
}

export const GET = tratar;
export const POST = tratar;
