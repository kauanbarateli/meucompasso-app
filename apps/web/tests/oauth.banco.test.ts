import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
});
afterAll(async () => {
  await ambiente.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  vi.unstubAllEnvs();
  await ambiente.fechar();
});

it("publica os metadados de autorização na rota oauth", async () => {
  const { GET } = await import("../app/oauth/[...caminho]/route.ts");
  const resposta = await GET(new Request(`${ORIGEM}/oauth/.well-known/oauth-authorization-server`));
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toMatchObject({ response_types_supported: ["code"] });
});

it("nega tarefas ao Timbro com permissão somente de publicar", async () => {
  const { createHash } = await import("node:crypto");
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const cliente = "timbro-tarefas";
  const token = "token_sintetico_timbro_tarefas";
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthClient" ("clientId", "redirectUris") VALUES ($1, '["https://timbro.exemplo.invalid/retorno"]'::jsonb)`,
    [cliente],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'timbro')",
    [a.titular, cliente],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'transcricoes.publicar')",
    [a.titular, cliente],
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
  await b.comando("criarTarefa", { changes: { title: { next: "Tarefa de B" } } });
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeTarefas`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(resposta.status).toBe(403);
  const consultar = () =>
    ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/listaDeTarefas`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
  const resumo = createHash("sha256").update(token).digest("base64url");
  await ambiente.banco.conexoes.query(
    'UPDATE identity."oauthAccessToken" SET "expiresAt" = $2 WHERE token = $1',
    [resumo, "2020-01-01T00:00:00Z"],
  );
  expect((await consultar()).status).toBe(401);
  await ambiente.banco.conexoes.query(
    'UPDATE identity."oauthAccessToken" SET "expiresAt" = $2 WHERE token = $1',
    [resumo, "2030-01-01T00:00:00Z"],
  );
  await ambiente.banco.conexoes.query(
    'UPDATE identity."oauthClient" SET disabled = true WHERE "clientId" = $1',
    [cliente],
  );
  expect((await consultar()).status).toBe(401);
  await ambiente.banco.conexoes.query(
    'UPDATE identity."oauthClient" SET disabled = false WHERE "clientId" = $1',
    [cliente],
  );
  await ambiente.banco.conexoes.query(
    'UPDATE identity."session" SET "expiresAt" = $2 WHERE id = $1',
    [sessoes.rows[0].id, "2020-01-01T00:00:00Z"],
  );
  expect((await consultar()).status).toBe(401);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(token);
});

it("mostra entrada ao iniciar autorização sem sessão", async () => {
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const titular = await ambiente.identidade.criarAcesso({
    nome: "Pessoa Sintética",
    email: "sintetico@exemplo.invalid",
    senha: "senha-sintetica-123",
  });
  const cliente = "mac-sem-sessao";
  const retorno = "https://mac-sem-sessao.exemplo.invalid/retorno";
  await ambiente.banco.conexoes.query(
    `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE") VALUES ($1, $1, $2::jsonb, 'none', '["authorization_code"]'::jsonb, '["code"]'::jsonb, true)`,
    [cliente, JSON.stringify([retorno])],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
    [titular, cliente],
  );
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: cliente,
    redirect_uri: retorno,
    scope: "openid",
    state: "estado",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  const inicio = await GET(new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`));
  const endereco = new URL(inicio.headers.get("location") ?? "", ORIGEM);
  expect(endereco.pathname).toBe("/oauth/entrada");
  const entrada = await GET(new Request(endereco));
  expect(entrada.status).toBe(200);
  const tela = await entrada.text();
  expect(tela).toContain('type="email"');
  // Quem não tem conta, ou esqueceu a senha, sai daqui sem levar o pedido pendente.
  expect(tela).toContain('<a href="/criar-conta?origem=app">Criar conta</a>');
  expect(tela).toContain('<a href="/recuperar-senha">Esqueci a senha</a>');
  const forjado = await POST(
    new Request(endereco, {
      method: "POST",
      headers: {
        origin: "https://outro.exemplo.invalid",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        email: "sintetico@exemplo.invalid",
        senha: "senha-sintetica-123",
      }),
    }),
  );
  expect(forjado.status).toBe(403);
  const login = await POST(
    new Request(endereco, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        email: "sintetico@exemplo.invalid",
        senha: "senha-sintetica-123",
      }),
    }),
  );
  expect(login.status).toBe(303);
  expect(login.headers.get("location")).toContain("/oauth/aceite");
  expect(login.headers.getSetCookie().length).toBeGreaterThan(0);
});

it("nega rotas de cadastro e de criação de clientes", async () => {
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const a = await ambiente.pessoa();
  const sessaoInterna = await GET(
    new Request(`${ORIGEM}/oauth/get-session`, { headers: { cookie: a.cookie } }),
  );
  expect(sessaoInterna.status).toBe(404);
  for (const caminho of ["/oauth/sign-up/email", "/oauth/oauth2/create-client"]) {
    const resposta = await POST(
      new Request(`${ORIGEM}${caminho}`, {
        method: "POST",
        headers: { cookie: a.cookie, origin: ORIGEM, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(resposta.status).toBe(404);
  }
});

it("não publica POST em authorize nem endpoints que não atende nos metadados", async () => {
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const resposta = await POST(new Request(`${ORIGEM}/oauth/oauth2/authorize`, { method: "POST" }));
  expect(resposta.status).toBe(404);
  const metadata = await GET(new Request(`${ORIGEM}/oauth/.well-known/oauth-authorization-server`));
  const corpo = (await metadata.json()) as Record<string, unknown>;
  expect(corpo).not.toHaveProperty("registration_endpoint");
  expect(corpo).not.toHaveProperty("revocation_endpoint");
  expect(corpo).not.toHaveProperty("introspection_endpoint");
});
