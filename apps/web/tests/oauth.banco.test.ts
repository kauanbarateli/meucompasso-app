import { fuso } from "@app/base/tempo";
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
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
  const esperado = await resposta.json();
  expect(esperado).toMatchObject({ response_types_supported: ["code"] });
});

for (const [arquivo, carregar] of Object.entries(
  import.meta.glob<{ GET: (pedido: Request) => Promise<Response> }>(
    "../app/.well-known/oauth-authorization-server/**/route.ts",
  ),
)) {
  it(`os metadados públicos são iguais para duas sessões: ${arquivo}`, async () => {
    const { GET: original } = await import("../app/oauth/[...caminho]/route.ts");
    const esperado = await (
      await original(new Request(`${ORIGEM}/oauth/.well-known/oauth-authorization-server`))
    ).json();
    const metadados = await carregar();
    const caminho = arquivo.replace("../app", "").replace(/\/route\.ts$/, "");
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    const pedir = (cookie: string) =>
      metadados.GET(new Request(`${ORIGEM}${caminho}`, { headers: { cookie } }));
    const paraA = await pedir(a.cookie);
    const paraB = await pedir(b.cookie);
    expect(paraA.status).toBe(200);
    expect(paraB.status).toBe(paraA.status);
    expect(await paraA.json()).toEqual(esperado);
    expect(await paraB.json()).toEqual(esperado);
  });
}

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
  expect(tela).toContain('<a href="/criar-conta" rel="noreferrer">Criar conta</a>');
  expect(tela).toContain('<a href="/recuperar-senha" rel="noreferrer">Esqueci a senha</a>');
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

/** Um pedido de autorização de um cliente, até a entrada. */
async function pedirEntrada(cliente: string, retorno: string, cookie?: string) {
  const { GET } = await import("../app/oauth/[...caminho]/route.ts");
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: cliente,
    redirect_uri: retorno,
    scope: "openid",
    state: "estado",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  const inicio = await GET(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      ...(cookie && { headers: { cookie } }),
    }),
  );
  return new URL(inicio.headers.get("location") ?? "", ORIGEM);
}

it("só o app do Mac é mandado de volta ao aplicativo depois de criar a conta", async () => {
  const { GET } = await import("../app/oauth/[...caminho]/route.ts");
  const doMac = await pedirEntrada("app-mac", "http://127.0.0.1/retorno");
  expect(await (await GET(new Request(doMac))).text()).toContain(
    '<a href="/criar-conta?origem=app" rel="noreferrer">Criar conta</a>',
  );
  for (const [cliente, retorno] of [
    ["timbro", "http://127.0.0.1/retorno"],
    ["agente-claude-code", "http://localhost:43000/callback"],
  ] as const) {
    const endereco = await pedirEntrada(cliente, retorno);
    expect(endereco.pathname, `${cliente} ${endereco.search}`).toBe("/oauth/entrada");
    const tela = await (await GET(new Request(endereco))).text();
    expect(tela, cliente).toContain('<a href="/criar-conta" rel="noreferrer">Criar conta</a>');
    expect(tela, cliente).not.toContain("origem=app");
  }
});

it("no aceite, usar outra conta sai do navegador e volta à entrada do mesmo pedido", async () => {
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const a = await ambiente.pessoa();
  // Com os textos aceitos, o aceite do aplicativo aparece direto.
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  const b = { email: `${crypto.randomUUID()}@exemplo.invalid`, senha: "senha-sintetica-123" };
  const titularDeB = await ambiente.identidade.criarAcesso({
    nome: "Outra Pessoa Sintética",
    ...b,
  });
  const retorno = "http://127.0.0.1/retorno";
  const aceite = await pedirEntrada("app-mac", retorno, a.cookie);
  expect(aceite.pathname).toBe("/oauth/aceite");
  const tela = await (await GET(new Request(aceite, { headers: { cookie: a.cookie } }))).text();
  expect(tela).toContain("Usar outra conta");
  const assinatura = tela.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  const trocar = (cabecalhos: Record<string, string>) =>
    POST(
      new Request(aceite, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...cabecalhos },
        body: new URLSearchParams({ permissoes_assinatura: assinatura, outra_conta: "sim" }),
      }),
    );
  expect((await trocar({ cookie: a.cookie, origin: "https://fora.exemplo.invalid" })).status).toBe(
    403,
  );
  const saida = await trocar({ cookie: a.cookie, origin: ORIGEM });
  expect(saida.status).toBe(303);
  const entrada = new URL(saida.headers.get("location") ?? "", ORIGEM);
  expect(entrada.pathname).toBe("/oauth/entrada");
  // O pedido é o mesmo, sem uma letra a mais nem a menos.
  expect(entrada.search).toBe(aceite.search);
  expect(saida.headers.getSetCookie().join()).toMatch(/session_token=;/);
  expect((await GET(new Request(aceite, { headers: { cookie: a.cookie } }))).status).toBe(401);
  const respondidos = await ambiente.banco.conexoes.query(
    "SELECT 1 FROM identity.authorized_client WHERE owner_id = $1",
    [a.titular],
  );
  expect(respondidos.rowCount).toBe(0);

  // A outra pessoa entra no mesmo pedido e é ela que o aceite mostra.
  await ambiente.banco.comoPessoa(titularDeB, (transacao) =>
    CONTA.criar(
      transacao,
      { titular: titularDeB, fuso: fuso("America/Sao_Paulo") },
      ambiente.relogio.agora(),
    ),
  );
  await aceitar(ambiente.banco, titularDeB, textosAtuais());
  const login = await POST(
    new Request(entrada, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: b.email, senha: b.senha }),
    }),
  );
  expect(login.status).toBe(303);
  const deB = new URL(login.headers.get("location") ?? "", ORIGEM);
  expect(deB.pathname).toBe("/oauth/aceite");
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const telaDeB = await (await GET(new Request(deB, { headers: { cookie } }))).text();
  expect(telaDeB).toContain(b.email);
  const { rows } = await ambiente.banco.conexoes.query(
    'SELECT email FROM identity."user" WHERE id = $1',
    [a.titular],
  );
  expect(telaDeB).not.toContain(rows[0].email);
  // E o pedido segue até o fim: o código volta para o mesmo lugar, com o mesmo estado.
  const aceito = await POST(
    new Request(deB, {
      method: "POST",
      headers: { cookie, origin: ORIGEM, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        permissoes_assinatura:
          telaDeB.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "",
        aceitar: "sim",
      }),
    }),
  );
  expect(aceito.status).toBe(303);
  const volta = new URL(aceito.headers.get("location") ?? "");
  expect(`${volta.origin}${volta.pathname}`).toBe(retorno);
  expect(volta.searchParams.get("state")).toBe("estado");
  expect(volta.searchParams.get("code")).toBeTruthy();
});
