/** Liga um agente de fora do aceite ao primeiro pedido MCP, para as provas. */
import { createHash } from "node:crypto";
import type { criarPropostas } from "@app/assistente/servidor";
import { criarServidorDeAgentes } from "@app/servidor/agentes";
import { criarApi } from "@app/servidor/api";
import { criarIdentidade, type Sessao } from "@app/servidor/identidade";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { type Ambiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { OPCOES_DOS_CLIENTES } from "../servidor/aplicativos.ts";

const CLIENTE = "agente-claude-code";
const RETORNO = "http://localhost:43000/callback";

export async function acessoDoAgente(
  ambiente: Ambiente,
  pessoa: Pessoa,
  capacidades: readonly string[],
) {
  const porta = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    ...OPCOES_DOS_CLIENTES,
  });
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: CLIENTE,
    redirect_uri: RETORNO,
    scope: "offline_access",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update("v".repeat(64)).digest("base64url"),
    code_challenge_method: "S256",
  });
  const autorizacao = await porta.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
  const texto = await (
    await porta.tratarAceite(new Request(pagina, { headers: { cookie: pessoa.cookie } }))
  ).text();
  const assinatura = texto.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  const aceite = await porta.tratarAceite(
    new Request(pagina, {
      method: "POST",
      headers: { cookie: pessoa.cookie, origin: ORIGEM },
      body: new URLSearchParams([
        ["aceitar", "sim"],
        ["permissoes_assinatura", assinatura],
        ...capacidades.map((nome): [string, string] => ["capacidade", nome]),
      ]),
    }),
  );
  const codigo = new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const resposta = await porta.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENTE,
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: RETORNO,
        code_verifier: "v".repeat(64),
      }),
    }),
    ambiente.relogio.agora(),
  );
  return { porta, token: String((await resposta.json()).access_token) };
}

export async function ligarAgente(
  ambiente: Ambiente,
  pessoa: Pessoa,
  capacidades: readonly string[],
  opcoes: {
    modulos: readonly ModuloNoServidor[];
    propostas: ReturnType<typeof criarPropostas>;
  },
) {
  const { porta, token } = await acessoDoAgente(ambiente, pessoa, capacidades);
  const fontes = { ...ambiente.fontes, modulos: opcoes.modulos };
  const tratar = criarServidorDeAgentes({
    ...fontes,
    identidade: porta,
    apiDaSessao: (sessao: Sessao) =>
      criarApi({ ...fontes, sessoes: { sessaoDe: async () => sessao } }),
    propostas: opcoes.propostas,
  });
  return async (method: string, params?: object) => {
    const resposta = await tratar(
      new Request(`${ORIGEM}/api/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const corpo = await resposta.json();
    // Na recusa vem o corpo inteiro, para quem precisa conferir o que ela diz.
    return corpo.result ?? corpo;
  };
}
