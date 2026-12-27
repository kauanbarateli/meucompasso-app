/** O fluxo de autorização pela porta de identidade, para as suítes que precisam de tokens. */
import { createHash } from "node:crypto";
import { expect } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";

let numero = 0;

export async function confirmarAceite(ambiente: Ambiente, pagina: URL, cookie: string) {
  const exibida = await ambiente.identidade.tratarAceite(
    new Request(pagina, { headers: { cookie } }),
  );
  const html = await exibida.text();
  expect(exibida.status, html).toBe(200);
  const assinatura = html.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  expect(assinatura).not.toBe("");
  return ambiente.identidade.tratarAceite(
    new Request(pagina, {
      method: "POST",
      headers: { cookie, origin: ORIGEM, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
}

/** Duas contas com um cliente autorizado a ler anotações, e os passos do fluxo. */
export async function prepararAutorizacao(ambiente: Ambiente) {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const cliente = `mac-abuso-${++numero}`;
  const outro = `${cliente}-outro`;
  const retorno = `https://${cliente}.exemplo.invalid/retorno`;
  for (const id of [cliente, outro]) {
    await ambiente.banco.conexoes.query(
      `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE") VALUES ($1, $1, $2::jsonb, 'none', '["authorization_code","refresh_token"]'::jsonb, '["code"]'::jsonb, true)`,
      [id, JSON.stringify([retorno])],
    );
    for (const pessoa of [a, b]) {
      await ambiente.banco.conexoes.query(
        "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
        [pessoa.titular, id],
      );
      await ambiente.banco.conexoes.query(
        "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.ler')",
        [pessoa.titular, id],
      );
    }
  }
  const verificador = "x".repeat(64);
  const desafio = createHash("sha256").update(verificador).digest("base64url");
  const parametros = () =>
    new URLSearchParams({
      response_type: "code",
      client_id: cliente,
      redirect_uri: retorno,
      scope: "openid",
      state: "estado-correto",
      code_challenge: desafio,
      code_challenge_method: "S256",
    });
  const pedir = (params: URLSearchParams, pessoa: Pessoa = a) =>
    ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/authorize?${params}`, {
        headers: { cookie: pessoa.cookie },
      }),
      ambiente.relogio.agora(),
    );
  const obterCodigo = async (pessoa: Pessoa = a, escopo = "openid") => {
    const params = parametros();
    params.set("scope", escopo);
    const autorizacao = await pedir(params, pessoa);
    const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
    const aceite = await confirmarAceite(ambiente, pagina, pessoa.cookie);
    expect(aceite.status).toBe(303);
    return new URL(aceite.headers.get("location") ?? "");
  };
  const trocar = (code: string, client_id = cliente, code_verifier = verificador) =>
    ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id,
          redirect_uri: retorno,
          code,
          code_verifier,
        }),
      }),
      ambiente.relogio.agora(),
    );
  return { a, b, cliente, outro, retorno, parametros, pedir, obterCodigo, trocar };
}
