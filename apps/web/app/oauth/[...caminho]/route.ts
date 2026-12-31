import { instante } from "@app/base/tempo";
import { type Banco, comPrazoDaCopia, criarBanco } from "@app/servidor/banco";
import { criarIdentidade, type Identidade, ligacoesDaEntrada } from "@app/servidor/identidade";
import { antesDoAceite } from "../../../servidor/aceite.ts";
import { OPCOES_DOS_CLIENTES } from "../../../servidor/aplicativos.ts";
import { cadastroAberto } from "../../../servidor/cadastro.ts";
import { limitarSenha } from "../../../servidor/limite-de-senha.ts";
import { montagem } from "../../../servidor/montagem.ts";
import { CAMINHOS_DA_AUTORIZACAO } from "../../../servidor/oauth.ts";

let identidade: Identidade | undefined;
let bancoDaIdentidade: Banco | undefined;
function obterIdentidade() {
  if (!identidade) {
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL });
    const segredo = process.env.SESSAO_SEGREDO;
    const origem = process.env.APP_ORIGEM;
    if (!segredo || !origem || !process.env.BANCO_SERVICO_URL)
      throw new Error("Falta configuração de identidade.");
    bancoDaIdentidade = banco;
    identidade = criarIdentidade({
      conexoes: banco.conexoes,
      segredo,
      origem,
      cabecalhoDeRede: process.env.CABECALHO_DE_REDE,
      ...OPCOES_DOS_CLIENTES,
      criarContaNaEntrada: () => cadastroAberto(),
    });
  }
  return identidade;
}

const escapar = (valor: string) =>
  valor.replace(
    /[&<>"']/g,
    (letra) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[letra] ?? "",
  );

async function entradaProtegida(pedido: Request): Promise<Response> {
  if (pedido.method !== "POST" || process.env.ABUSO_LIMITES_ATIVOS !== "sim")
    return obterIdentidade().tratarEntrada(pedido);
  if (pedido.headers.get("origin") !== process.env.APP_ORIGEM)
    return new Response("Pedido recusado", { status: 403 });
  let campos: FormData;
  try {
    campos = await pedido.clone().formData();
  } catch {
    return obterIdentidade().tratarEntrada(pedido);
  }
  const email = campos.get("email");
  const senha = campos.get("senha");
  if (typeof email !== "string" || typeof senha !== "string" || email.length > 320)
    return obterIdentidade().tratarEntrada(pedido);
  try {
    const servico = montagem();
    const reserva = await limitarSenha(
      servico.banco.conexoes,
      pedido,
      { email },
      {
        token: campos.get("desafio-token"),
        resposta: campos.get("desafio-resposta"),
      },
    );
    const cabecalhos = {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    };
    if (reserva.situacao === "espera")
      return new Response(
        '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Entrar</title><main><h1>Entrar</h1><p role="alert">Muitas tentativas. Aguarde e tente novamente.</p><a href="">Voltar para entrar</a></main></html>',
        { status: 429, headers: cabecalhos },
      );
    if (reserva.situacao === "desafio") {
      const { token, pergunta } = reserva.desafio;
      const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Entrar</title><main><h1>Entrar</h1><p role="alert">Resolva o desafio para continuar.</p><form method="post"><label>E-mail <input type="email" name="email" autocomplete="username" value="${escapar(email)}" required></label><label>Senha <input type="password" name="senha" autocomplete="current-password" required></label><input type="hidden" name="desafio-token" value="${escapar(token)}"><label>${escapar(pergunta)} <input name="desafio-resposta" autocomplete="off" required></label><button>Entrar</button></form>${ligacoesDaEntrada(pedido, cadastroAberto())}</main></html>`;
      return new Response(html, { status: 429, headers: cabecalhos });
    }
    const resposta = await obterIdentidade().tratarEntrada(pedido);
    await reserva.concluir(resposta.status !== 401);
    return resposta;
  } catch {
    return new Response("Não foi possível entrar agora. Tente mais tarde.", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
}

async function tratarSemProtecao(pedido: Request) {
  const caminho = new URL(pedido.url).pathname;
  if (!(CAMINHOS_DA_AUTORIZACAO as readonly string[]).includes(caminho)) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  // A tela mostra nome e e-mail: com texto por aceitar, o aceite vem antes (ADR 0026).
  if (caminho === "/oauth/aceite") {
    return antesDoAceite(pedido).then((antes) => antes ?? obterIdentidade().tratarAceite(pedido));
  }
  if (caminho === "/oauth/entrada") return entradaProtegida(pedido);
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

async function tratar(pedido: Request) {
  const caminho = new URL(pedido.url).pathname;
  let protege =
    (caminho === "/oauth/aceite" && pedido.method === "POST") ||
    (caminho === "/oauth/oauth2/authorize" && pedido.method === "GET");
  if (caminho === "/oauth/oauth2/token" && pedido.method === "POST") {
    try {
      const tipo = pedido.headers.get("content-type") ?? "";
      const corpo = /^application\/json\b/i.test(tipo)
        ? ((await pedido.clone().json()) as { grant_type?: unknown })
        : Object.fromEntries(await pedido.clone().formData());
      protege = corpo.grant_type === "authorization_code";
    } catch {
      // O tratamento normal recusa o corpo inválido sem gravar.
    }
  }
  if (!protege) return tratarSemProtecao(pedido);
  obterIdentidade();
  if (!bancoDaIdentidade) throw new Error("Banco da identidade indisponível.");
  try {
    return await comPrazoDaCopia(bancoDaIdentidade, () => tratarSemProtecao(pedido));
  } catch {
    return Response.json({ error: "temporarily_unavailable" }, { status: 503 });
  }
}

export const GET = tratar;
export const POST = tratar;
