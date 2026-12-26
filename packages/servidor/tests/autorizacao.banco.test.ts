import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

async function confirmar(pagina: URL, cookie: string) {
  const exibida = await ambiente.identidade.tratarAceite(
    new Request(pagina, { headers: { cookie } }),
  );
  const html = await exibida.text();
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

it("expõe os metadados de autorização para clientes", async () => {
  const identidade = ambiente.identidade as typeof ambiente.identidade & {
    tratarAutorizacao?: (pedido: Request) => Promise<Response>;
  };
  expect(identidade.tratarAutorizacao).toBeTypeOf("function");
  const resposta = await identidade.tratarAutorizacao?.(
    new Request(`${ORIGEM}/oauth/.well-known/oauth-authorization-server`),
  );
  expect(resposta?.status).toBe(200);
  expect(await resposta?.json()).toMatchObject({ response_types_supported: ["code"] });
});

it("recusa registro dinâmico de cliente sem autorização", async () => {
  const resposta = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGEM },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:8765/retorno"] }),
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(403);
});

it("reconhece três clientes sintéticos cadastrados pelo serviço", async () => {
  const pessoa = await ambiente.pessoa();
  for (const cliente of ["mac-sintetico", "timbro-sintetico", "agente-sintetico"]) {
    const retorno = `https://${cliente}.exemplo.invalid/retorno`;
    await ambiente.banco.conexoes.query(
      `INSERT INTO identity."oauthClient"
       ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE")
       VALUES ($1, $1, $2::jsonb, 'none', '["authorization_code","refresh_token"]'::jsonb, '["code"]'::jsonb, true)`,
      [cliente, JSON.stringify([retorno])],
    );
    const parametros = new URLSearchParams({
      response_type: "code",
      client_id: cliente,
      redirect_uri: retorno,
      scope: "openid",
      state: "estado-sintetico",
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
    });
    const resposta = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
        headers: { cookie: pessoa.cookie },
      }),
      ambiente.relogio.agora(),
    );
    expect(resposta.status).toBe(302);
    expect(resposta.headers.get("location")).toContain("/oauth/aceite");
  }
});

it("mostra conta, cliente e capacidade antes do aceite", async () => {
  const pessoa = await ambiente.pessoa();
  const retorno = "https://mac.exemplo.invalid/retorno";
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE") VALUES ('mac-aceite', 'Mac sintético', $1::jsonb, 'none', '["authorization_code"]'::jsonb, '["code"]'::jsonb, true)`,
    [JSON.stringify([retorno])],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, $3)",
    [pessoa.titular, "mac-aceite", "mac"],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, $3)",
    [pessoa.titular, "mac-aceite", "openid"],
  );
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "mac-aceite",
    redirect_uri: retorno,
    scope: "openid",
    state: "estado-sintetico",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  const autorizacao = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const local = autorizacao.headers.get("location");
  expect(local).toBeTruthy();
  const identidade = ambiente.identidade as typeof ambiente.identidade & {
    tratarAceite?: (pedido: Request) => Promise<Response>;
  };
  expect(identidade.tratarAceite).toBeTypeOf("function");
  const pagina = await identidade.tratarAceite?.(
    new Request(new URL(local ?? "", ORIGEM), { headers: { cookie: pessoa.cookie } }),
  );
  expect(pagina?.status).toBe(200);
  expect(pagina?.headers.get("content-security-policy")).toContain("https://mac.exemplo.invalid");
  const conteudo = await pagina?.text();
  expect(conteudo).toContain("Mac sintético");
  expect(conteudo).toContain("Pessoa Sintética");
  const [conta] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [pessoa.titular],
  );
  expect(conteudo).toContain(conta?.email);
  expect(conteudo).toContain("openid");
  const forjado = await identidade.tratarAceite?.(
    new Request(new URL(local ?? "", ORIGEM), {
      method: "POST",
      headers: {
        cookie: pessoa.cookie,
        origin: "https://outro.exemplo.invalid",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "aceitar=sim",
    }),
  );
  expect(forjado?.status).toBe(403);
  const assinatura = conteudo?.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  expect(assinatura).not.toBe("");
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, $3)",
    [pessoa.titular, "mac-aceite", "capacidade.nova"],
  );
  const mudanca = await identidade.tratarAceite?.(
    new Request(new URL(local ?? "", ORIGEM), {
      method: "POST",
      headers: {
        cookie: pessoa.cookie,
        origin: ORIGEM,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
  expect(mudanca?.status).toBe(409);
  await ambiente.banco.conexoes.query(
    "DELETE FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, "mac-aceite"],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
    [pessoa.titular, "mac-aceite"],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'openid')",
    [pessoa.titular, "mac-aceite"],
  );
  const recriada = await identidade.tratarAceite?.(
    new Request(new URL(local ?? "", ORIGEM), {
      method: "POST",
      headers: {
        cookie: pessoa.cookie,
        origin: ORIGEM,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
  expect(recriada?.status).toBe(409);
});

it("autoriza cliente com PKCE e usa o token na API", async () => {
  const { createHash } = await import("node:crypto");
  const pessoa = await ambiente.pessoa();
  const cliente = "mac-fluxo";
  const retorno = "https://mac-fluxo.exemplo.invalid/retorno";
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", "metadata") VALUES ($1, 'Mac de teste', $2::jsonb, 'none', '["authorization_code"]'::jsonb, '["code"]'::jsonb, true, '{"canal":"mac"}'::jsonb)`,
    [cliente, JSON.stringify([retorno])],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, $3)",
    [pessoa.titular, cliente, "mac"],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, $3)",
    [pessoa.titular, cliente, "openid"],
  );
  const verificador = "v".repeat(64);
  const desafio = createHash("sha256").update(verificador).digest("base64url");
  const { readFile } = await import("node:fs/promises");
  const { Ajv2020 } = await import("ajv/dist/2020.js");
  const lerContrato = async (nome: string) =>
    JSON.parse(
      await readFile(new URL(`../../../contracts/autorizacao/v1/${nome}`, import.meta.url), "utf8"),
    );
  const exemplo = (await lerContrato("pedido.exemplo.json")) as Record<string, string>;
  const schema = await lerContrato("pedido.schema.json");
  expect(new Ajv2020({ strict: false }).validate(schema, exemplo)).toBe(true);
  expect(exemplo.code_challenge).toBe(desafio);
  const parametros = new URLSearchParams(exemplo);
  const autorizacao = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
  const aceite = await confirmar(pagina, pessoa.cookie);
  expect(aceite.status).toBe(303);
  const volta = new URL(aceite.headers.get("location") ?? "");
  expect(volta.searchParams.get("state")).toBe("estado-sintetico");
  const troca = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: cliente,
        redirect_uri: retorno,
        code: volta.searchParams.get("code") ?? "",
        code_verifier: verificador,
      }),
    }),
    ambiente.relogio.agora(),
  );
  expect(troca.status).toBe(200);
  const tokens = (await troca.json()) as { access_token: string };
  const schemaToken = await lerContrato("token.schema.json");
  expect(
    new Ajv2020({ strict: false }).validate(schemaToken, await lerContrato("token.exemplo.json")),
  ).toBe(true);
  expect(new Ajv2020({ strict: false }).validate(schemaToken, tokens)).toBe(true);
  const { criarApi } = await import("../api.ts");
  const modulos = ambiente.fontes.modulos.map((modulo) => ({
    ...modulo,
    consultas: Object.fromEntries(
      Object.entries(modulo.consultas).map(([nome, consulta]) => [
        nome,
        consulta.soNoAplicativo ? consulta : { ...consulta, capacidade: "openid" },
      ]),
    ),
  }));
  const api = criarApi({ ...ambiente.fontes, modulos });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(resposta.status).toBe(200);
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, $3)",
    [pessoa.titular, cliente, "capacidade.nova"],
  );
  const modulosNovos = ambiente.fontes.modulos.map((modulo) => ({
    ...modulo,
    consultas: Object.fromEntries(
      Object.entries(modulo.consultas).map(([nome, consulta]) => [
        nome,
        consulta.soNoAplicativo ? consulta : { ...consulta, capacidade: "capacidade.nova" },
      ]),
    ),
  }));
  const apiNova = criarApi({ ...ambiente.fontes, modulos: modulosNovos });
  const ampliacao = await apiNova.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(ampliacao.status).toBe(403);
  await ambiente.banco.conexoes.query(
    "DELETE FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2 AND capability = $3",
    [pessoa.titular, cliente, "capacidade.nova"],
  );
  const ambigua = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${tokens.access_token}`, cookie: pessoa.cookie },
    }),
  );
  expect(ambigua.status).toBe(401);
  await ambiente.banco.conexoes.query(
    "DELETE FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2 AND capability = $3",
    [pessoa.titular, cliente, "openid"],
  );
  const semCapacidade = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(semCapacidade.status).toBe(403);
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, $3)",
    [pessoa.titular, cliente, "openid"],
  );
  const aposReinclusao = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(aposReinclusao.status).toBe(403);
  const novaAutorizacao = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const novoAceite = await confirmar(
    new URL(novaAutorizacao.headers.get("location") ?? "", ORIGEM),
    pessoa.cookie,
  );
  expect(novoAceite.status).toBe(303);
  const aposAceite = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(aposAceite.status).toBe(200);
  const [antesRevogar] = await ambiente.comoAdmin<{ generation: string }>(
    "SELECT generation FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, cliente],
  );
  await ambiente.banco.conexoes.query(
    "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, cliente, ambiente.relogio.agora()],
  );
  const [aposRevogar] = await ambiente.comoAdmin<{ generation: string }>(
    "SELECT generation FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, cliente],
  );
  expect(aposRevogar?.generation).not.toBe(antesRevogar?.generation);
  const [tokensRestantes] = await ambiente.comoAdmin<{ total: string }>(
    'SELECT count(*)::text AS total FROM identity."oauthAccessToken" WHERE "userId" = $1 AND "clientId" = $2',
    [pessoa.titular, cliente],
  );
  expect(tokensRestantes?.total).toBe("0");
  const consultar = () =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      }),
    );
  expect((await consultar()).status).toBe(401);
  await ambiente.banco.conexoes.query(
    "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, cliente],
  );
  expect((await consultar()).status).toBe(401);
  const saida = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/sign-out`, {
      method: "POST",
      headers: { cookie: pessoa.cookie, origin: ORIGEM },
    }),
    ambiente.relogio.agora(),
  );
  expect(saida.status).toBe(200);
  expect((await consultar()).status).toBe(401);
});

it("Timbro publica sem ler anotações e não acessa a conta B", async () => {
  const { createHash } = await import("node:crypto");
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const cliente = "timbro-publicador";
  const token = "marcador_sintetico_token_timbro";
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris") VALUES ($1, $1, '["https://timbro.exemplo.invalid/retorno"]'::jsonb)`,
    [cliente],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, $3)",
    [a.titular, cliente, "timbro"],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, $3)",
    [a.titular, cliente, "anotacoes.escrever"],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.approved_client_capability (owner_id, client_id, capability) SELECT owner_id, client_id, capability FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2",
    [a.titular, cliente],
  );
  const resumoCodigo = `codigo-sintetico-${cliente}`;
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version) SELECT $3, owner_id, client_id, generation, version FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [a.titular, cliente, resumoCodigo],
  );
  const sessoes = await ambiente.banco.conexoes.query(
    'SELECT id FROM identity."session" WHERE "userId" = $1',
    [a.titular],
  );
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthAccessToken" (token, "clientId", "sessionId", "userId", "expiresAt", "createdAt", scopes, "authorizationCodeId") VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb, $7)`,
    [
      createHash("sha256").update(token).digest("base64url"),
      cliente,
      sessoes.rows[0].id,
      a.titular,
      "2030-01-01T00:00:00Z",
      ambiente.relogio.agora(),
      resumoCodigo,
    ],
  );
  const headers = { authorization: `Bearer ${token}` };
  const escrita = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(a.envelope("criarAnotacao", novaAnotacao("transcrição sintética"))),
    }),
  );
  expect(escrita.status).toBe(200);
  const leitura = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, { headers }),
  );
  expect(leitura.status).toBe(403);
  expect((await b.consulta("listaDeAnotacoes")).corpo.data.anotacoes).toEqual([]);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(token);
});

it("troca renovação e derruba a família quando há reuso", async () => {
  const { createHash } = await import("node:crypto");
  const pessoa = await ambiente.pessoa();
  const cliente = "mac-renovacao";
  const retorno = "https://renovacao.exemplo.invalid/retorno";
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE") VALUES ($1, 'Mac de teste', $2::jsonb, 'none', '["authorization_code","refresh_token"]'::jsonb, '["code"]'::jsonb, true)`,
    [cliente, JSON.stringify([retorno])],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
    [pessoa.titular, cliente],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.ler')",
    [pessoa.titular, cliente],
  );
  const verificador = "r".repeat(64);
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: cliente,
    redirect_uri: retorno,
    scope: "openid offline_access",
    state: "estado-renovacao",
    code_challenge: createHash("sha256").update(verificador).digest("base64url"),
    code_challenge_method: "S256",
  });
  const autorizacao = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
  const aceite = await confirmar(pagina, pessoa.cookie);
  expect(aceite.status).toBe(303);
  const codigo = new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const trocar = (corpo: Record<string, string>) =>
    ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(corpo),
      }),
      ambiente.relogio.agora(),
    );
  const inicial = await trocar({
    grant_type: "authorization_code",
    client_id: cliente,
    redirect_uri: retorno,
    code: codigo,
    code_verifier: verificador,
  });
  expect(inicial.status).toBe(200);
  const primeiro = (await inicial.json()) as { refresh_token: string };
  const renovar = (token: string) =>
    trocar({ grant_type: "refresh_token", client_id: cliente, refresh_token: token });
  const rotacao = await renovar(primeiro.refresh_token);
  expect(rotacao.status).toBe(200);
  const segundo = (await rotacao.json()) as { refresh_token: string; access_token: string };
  expect(segundo.refresh_token).not.toBe(primeiro.refresh_token);
  // Passada a janela de repetição, o já trocado é reuso.
  const depois = Date.now() + 61_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(depois);
    expect((await renovar(primeiro.refresh_token)).status).toBe(400);
    expect((await renovar(segundo.refresh_token)).status).toBe(400);
  } finally {
    vi.useRealTimers();
  }
  const acesso = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
      headers: { authorization: `Bearer ${segundo.access_token}` },
    }),
  );
  expect(acesso.status).toBe(401);
});
