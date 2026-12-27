import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { abrirAnotacoes } from "./apoio.ts";
import { confirmarAceite, prepararAutorizacao } from "./autorizacao-apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

const confirmar = (pagina: URL, cookie: string) => confirmarAceite(ambiente, pagina, cookie);
const preparar = () => prepararAutorizacao(ambiente);

/**
 * Segura a biblioteca logo depois da consulta da porta: o cadastro do cliente é a primeira coisa
 * que ela lê, e a porta não o lê antes. Com ela parada, faz `durante` e solta.
 */
async function pararDepoisDaConsulta(
  operar: () => Promise<Response>,
  durante: () => Promise<unknown>,
) {
  const trava = await ambiente.banco.conexoes.connect();
  try {
    await trava.query("BEGIN");
    await trava.query('LOCK TABLE identity."oauthClient" IN ACCESS EXCLUSIVE MODE');
    const operacao = operar();
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ parado: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = 'identity."oauthClient"'::regclass AND NOT granted) AS parado`,
        );
        expect(linha?.parado).toBe(true);
      },
      { timeout: 5000, interval: 20 },
    );
    await durante();
    await trava.query("COMMIT");
    return await operacao;
  } finally {
    await trava.query("ROLLBACK");
    trava.release();
  }
}

it("recusa PKCE ausente para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const params = c.parametros();
    params.delete("code_challenge");
    params.delete("code_challenge_method");
    const resposta = await c.pedir(params, pessoa);
    expect(resposta.headers.get("location") ?? "").not.toContain("/oauth/aceite");
  }
});

it("recusa PKCE simples para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const params = c.parametros();
    params.set("code_challenge_method", "plain");
    const resposta = await c.pedir(params, pessoa);
    expect(resposta.headers.get("location") ?? "").not.toContain("/oauth/aceite");
  }
});

it("recusa retorno desconhecido ou parecido para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b])
    for (const retorno of ["https://desconhecido.exemplo.invalid/retorno", `${c.retorno}/extra`]) {
      const params = c.parametros();
      params.set("redirect_uri", retorno);
      const resposta = await c.pedir(params, pessoa);
      expect(resposta.headers.get("location") ?? "").not.toContain(retorno);
      expect(resposta.headers.get("location") ?? "").not.toContain("/oauth/aceite");
    }
});

it("recusa verificador PKCE errado para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    expect(
      (await c.trocar(volta.searchParams.get("code") ?? "", c.cliente, "z".repeat(64))).status,
    ).toBe(400);
  }
});

it("recusa código de outro cliente para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    expect((await c.trocar(volta.searchParams.get("code") ?? "", c.outro)).status).toBe(400);
  }
});

it("recusa código reutilizado para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    const codigo = volta.searchParams.get("code") ?? "";
    expect((await c.trocar(codigo)).status).toBe(200);
    expect((await c.trocar(codigo)).status).toBe(400);
  }
});

it("aceita no máximo uma troca concorrente do mesmo código para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    const codigo = volta.searchParams.get("code") ?? "";
    const respostas = await Promise.all([c.trocar(codigo), c.trocar(codigo)]);
    expect(respostas.map((r) => r.status).sort()).toEqual([200, 400]);
  }
});

it("cliente recusa retorno com estado trocado para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    const aceitarRetorno = (url: URL, estadoEsperado: string) =>
      url.searchParams.get("state") === estadoEsperado ? url.searchParams.get("code") : null;
    expect(aceitarRetorno(volta, "estado-correto")).toBeTruthy();
    volta.searchParams.set("state", "estado-trocado");
    expect(aceitarRetorno(volta, "estado-correto")).toBeNull();
  }
});

it("token de uma conta não consulta dados da outra", async () => {
  const c = await preparar();
  await c.b.comando("criarAnotacao", {
    changes: { label: { next: "Só B" }, secret: { next: "" } },
  });
  const volta = await c.obterCodigo(c.a);
  const troca = await c.trocar(volta.searchParams.get("code") ?? "");
  expect(troca.status).toBe(200);
  const token = ((await troca.json()) as { access_token: string }).access_token;
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes?owner_id=${c.b.titular}`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(resposta.status).toBe(200);
  expect(((await resposta.json()) as { data: { anotacoes: string[] } }).data.anotacoes).toEqual([]);
  expect((await c.b.consulta("listaDeAnotacoes")).corpo.data.anotacoes).toEqual(["Só B"]);
});

it("recusa pedido de aceite após dez minutos para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const autorizacao = await c.pedir(c.parametros(), pessoa);
    const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
    const agora = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(agora + 601_000);
      const resposta = await ambiente.identidade.tratarAceite(
        new Request(pagina, {
          method: "POST",
          headers: {
            cookie: pessoa.cookie,
            origin: ORIGEM,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "aceitar=sim",
        }),
      );
      expect(resposta.status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
  }
});

it("recusa renovar depois da saída para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const troca = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(troca.status).toBe(200);
    const token = ((await troca.json()) as { refresh_token: string }).refresh_token;
    const saida = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/sign-out`, {
        method: "POST",
        headers: { cookie: pessoa.cookie, origin: ORIGEM },
      }),
      ambiente.relogio.agora(),
    );
    expect(saida.status).toBe(200);
    const renovacao = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: c.cliente,
          refresh_token: token,
        }),
      }),
      ambiente.relogio.agora(),
    );
    expect(renovacao.status).toBe(400);
  }
});

it("não guarda código ou token em claro nem os põe no diagnóstico", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    const codigo = volta.searchParams.get("code") ?? "";
    expect(codigo).not.toBe("");
    const codigosEmClaro = await ambiente.comoAdmin<{ total: string }>(
      'SELECT count(*)::text AS total FROM identity."verification" WHERE identifier = $1 OR value LIKE $2',
      [codigo, `%${codigo}%`],
    );
    expect(codigosEmClaro[0]?.total).toBe("0");
    const troca = await c.trocar(codigo);
    expect(troca.status).toBe(200);
    const token = ((await troca.json()) as { access_token: string }).access_token;
    const tokensEmClaro = await ambiente.comoAdmin<{ total: string }>(
      'SELECT count(*)::text AS total FROM identity."oauthAccessToken" WHERE token = $1',
      [token],
    );
    expect(tokensEmClaro[0]?.total).toBe("0");
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(codigo);
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(token);
  }
});

it("reutilização de renovação derruba a família de cada conta", async () => {
  const c = await preparar();
  const renovar = (token: string) =>
    ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: c.cliente,
          refresh_token: token,
        }),
      }),
      ambiente.relogio.agora(),
    );
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const inicial = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(inicial.status).toBe(200);
    const antigo = ((await inicial.json()) as { refresh_token: string }).refresh_token;
    const rotacao = await renovar(antigo);
    expect(rotacao.status).toBe(200);
    const novo = ((await rotacao.json()) as { refresh_token: string }).refresh_token;
    // Dentro da janela, a repetição devolve o mesmo par e não derruba nada.
    const repetida = await renovar(antigo);
    expect(repetida.status).toBe(200);
    expect(((await repetida.json()) as { refresh_token: string }).refresh_token).toBe(novo);
    const depois = Date.now() + 61_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(depois);
      expect((await renovar(antigo)).status).toBe(400);
      expect((await renovar(novo)).status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
  }
});

it("recusa parâmetros de aceite alterados e origem forjada para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const autorizacao = await c.pedir(c.parametros(), pessoa);
    const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
    const alterada = new URL(pagina);
    alterada.searchParams.set("client_id", c.outro);
    const aceitar = (url: URL, origin: string) =>
      ambiente.identidade.tratarAceite(
        new Request(url, {
          method: "POST",
          headers: {
            cookie: pessoa.cookie,
            origin,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "aceitar=sim",
        }),
      );
    expect((await aceitar(alterada, ORIGEM)).status).toBe(400);
    expect((await aceitar(pagina, "https://outro.exemplo.invalid")).status).toBe(403);
  }
});

it("aceita retornos nativos cadastrados e apenas porta variável no loopback", async () => {
  const c = await preparar();
  const casos = [
    {
      id: "nativo-esquema",
      cadastrado: "app.exemplo:/retorno",
      pedido: "app.exemplo:/retorno",
      parecido: "app.exemplo:/outro",
    },
    {
      id: "nativo-loopback",
      cadastrado: "http://127.0.0.1:32000/retorno",
      pedido: "http://127.0.0.1:43000/retorno",
      parecido: "http://127.0.0.1:43000/outro",
    },
  ];
  for (const caso of casos) {
    await ambiente.banco.conexoes.query(
      `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", "applicationType") VALUES ($1, $1, $2::jsonb, 'none', '["authorization_code"]'::jsonb, '["code"]'::jsonb, true, 'native')`,
      [caso.id, JSON.stringify([caso.cadastrado])],
    );
    for (const pessoa of [c.a, c.b]) {
      await ambiente.banco.conexoes.query(
        "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
        [pessoa.titular, caso.id],
      );
      const params = c.parametros();
      params.set("client_id", caso.id);
      params.set("redirect_uri", caso.pedido);
      const aceito = await c.pedir(params, pessoa);
      expect(aceito.headers.get("location") ?? "").toContain("/oauth/aceite");
      const pagina = new URL(aceito.headers.get("location") ?? "", ORIGEM);
      const vista = await ambiente.identidade.tratarAceite(
        new Request(pagina, { headers: { cookie: pessoa.cookie } }),
      );
      expect(vista.status).toBe(200);
      const retorno = new URL(caso.pedido);
      const fonte =
        retorno.protocol === "http:" || retorno.protocol === "https:"
          ? retorno.origin
          : retorno.protocol;
      const csp = vista.headers.get("content-security-policy") ?? "";
      expect(csp).toBe(
        `default-src 'none'; form-action 'self' ${fonte}; base-uri 'none'; frame-ancestors 'none'`,
      );
      const aceite = await confirmar(pagina, pessoa.cookie);
      expect(aceite.status).toBe(303);
      expect(aceite.headers.get("location") ?? "").toContain(caso.pedido);
      params.set("redirect_uri", caso.parecido);
      const recusado = await c.pedir(params, pessoa);
      expect(recusado.headers.get("location") ?? "").not.toContain("/oauth/aceite");
      expect(recusado.headers.get("location") ?? "").not.toContain(caso.parecido);
    }
  }
});

it("revogar e reativar não recupera a renovação anterior", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const troca = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(troca.status).toBe(200);
    const token = ((await troca.json()) as { refresh_token: string }).refresh_token;
    await ambiente.banco.conexoes.query(
      "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, c.cliente, ambiente.relogio.agora()],
    );
    const renovar = () =>
      ambiente.identidade.tratarAutorizacao(
        new Request(`${ORIGEM}/oauth/oauth2/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: c.cliente,
            refresh_token: token,
          }),
        }),
        ambiente.relogio.agora(),
      );
    expect((await renovar()).status).toBe(400);
    await ambiente.banco.conexoes.query(
      "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, c.cliente],
    );
    expect((await renovar()).status).toBe(400);
  }
});

it("exclui a identidade em cascata sem apagar concessões da outra conta", async () => {
  const c = await preparar();
  const voltaA = await c.obterCodigo(c.a);
  expect((await c.trocar(voltaA.searchParams.get("code") ?? "")).status).toBe(200);
  const voltaB = await c.obterCodigo(c.b);
  expect((await c.trocar(voltaB.searchParams.get("code") ?? "")).status).toBe(200);
  await ambiente.banco.conexoes.query('DELETE FROM identity."user" WHERE id = $1', [c.a.titular]);
  const a = await ambiente.banco.conexoes.query(
    "SELECT 1 FROM identity.authorized_client WHERE owner_id = $1",
    [c.a.titular],
  );
  const b = await ambiente.banco.conexoes.query(
    "SELECT 1 FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [c.b.titular, c.cliente],
  );
  expect(a.rowCount).toBe(0);
  expect(b.rowCount).toBe(1);
});

it("revogar e recriar concessão invalida o código pendente", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    const codigo = volta.searchParams.get("code") ?? "";
    await ambiente.banco.conexoes.query(
      "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, c.cliente, ambiente.relogio.agora()],
    );
    expect((await c.trocar(codigo)).status).toBe(400);
    await ambiente.banco.conexoes.query(
      "DELETE FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, c.cliente],
    );
    await ambiente.banco.conexoes.query(
      "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
      [pessoa.titular, c.cliente],
    );
    await ambiente.banco.conexoes.query(
      "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.ler')",
      [pessoa.titular, c.cliente],
    );
    expect((await c.trocar(codigo)).status).toBe(400);
  }
});

it("recusa concessões fora de código e renovação", async () => {
  const c = await preparar();
  const resposta = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.cliente }),
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(400);
  expect(await resposta.json()).toMatchObject({ error: "unsupported_grant_type" });
});

it("recriar concessão e aceitar de novo não recupera token anterior", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa);
    const troca = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(troca.status).toBe(200);
    const token = ((await troca.json()) as { access_token: string }).access_token;
    await ambiente.banco.conexoes.query(
      "DELETE FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, c.cliente],
    );
    await ambiente.banco.conexoes.query(
      "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
      [pessoa.titular, c.cliente],
    );
    await ambiente.banco.conexoes.query(
      "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.ler')",
      [pessoa.titular, c.cliente],
    );
    await c.obterCodigo(pessoa);
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(resposta.status).toBe(401);
  }
});

it("código e token não aparecem em recibos ou erros", async () => {
  const c = await preparar();
  const volta = await c.obterCodigo(c.a);
  const codigo = volta.searchParams.get("code") ?? "";
  const erro = await c.trocar(codigo, c.cliente, "z".repeat(64));
  expect(erro.status).toBe(400);
  expect(await erro.text()).not.toContain(codigo);
  const troca = await c.trocar(codigo);
  expect(troca.status).toBe(200);
  const token = ((await troca.json()) as { access_token: string }).access_token;
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.escrever')",
    [c.a.titular, c.cliente],
  );
  await ambiente.banco.conexoes.query(
    "INSERT INTO identity.approved_client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.escrever')",
    [c.a.titular, c.cliente],
  );
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(
        c.a.envelope("criarAnotacao", { changes: { label: { next: "sintético" } } }),
      ),
    }),
  );
  expect(resposta.status).toBe(200);
  const recibo = await resposta.text();
  expect(recibo).not.toContain(token);
  expect(recibo).not.toContain(codigo);
  const erros = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{",
    }),
  );
  const erroTexto = await erros.text();
  expect(erroTexto).not.toContain(token);
  expect(erroTexto).not.toContain(codigo);
  const recibos = JSON.stringify(
    await ambiente.comoAdmin(
      "SELECT to_jsonb(r)::text AS linha FROM operation_receipts r WHERE owner_id = $1",
      [c.a.titular],
    ),
  );
  expect(recibos).not.toContain(token);
  expect(recibos).not.toContain(codigo);
});

it("revogação entre consulta e troca impede uso de qualquer token emitido", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const resposta = await pararDepoisDaConsulta(
      () =>
        ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              client_id: c.cliente,
              redirect_uri: c.retorno,
              code: volta.searchParams.get("code") ?? "",
              code_verifier: "x".repeat(64),
            }),
          }),
          ambiente.relogio.agora(),
        ),
      () =>
        ambiente.banco.conexoes.query(
          "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
          [pessoa.titular, c.cliente, ambiente.relogio.agora()],
        ),
    );
    expect(resposta.status).toBe(200);
    const tokens = (await resposta.json()) as { access_token: string; refresh_token: string };
    const consultar = () =>
      ambiente.api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
          headers: { authorization: `Bearer ${tokens.access_token}` },
        }),
      );
    const renovar = () =>
      ambiente.identidade.tratarAutorizacao(
        new Request(`${ORIGEM}/oauth/oauth2/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: c.cliente,
            refresh_token: tokens.refresh_token,
          }),
        }),
        ambiente.relogio.agora(),
      );
    expect((await consultar()).status).toBe(401);
    expect((await renovar()).status).toBe(400);
    await ambiente.banco.conexoes.query(
      "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, c.cliente],
    );
    await c.obterCodigo(pessoa);
    expect((await consultar()).status).toBe(401);
    expect((await renovar()).status).toBe(400);
  }
});

it("revogação entre consulta e renovação impede uso de qualquer token emitido", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const troca = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(troca.status).toBe(200);
    const antigo = ((await troca.json()) as { refresh_token: string }).refresh_token;
    const resposta = await pararDepoisDaConsulta(
      () =>
        ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              client_id: c.cliente,
              refresh_token: antigo,
            }),
          }),
          ambiente.relogio.agora(),
        ),
      () =>
        ambiente.banco.conexoes.query(
          "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
          [pessoa.titular, c.cliente, ambiente.relogio.agora()],
        ),
    );
    if (resposta.status === 200) {
      const tokens = (await resposta.json()) as { access_token: string; refresh_token: string };
      const consultar = () =>
        ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
            headers: { authorization: `Bearer ${tokens.access_token}` },
          }),
        );
      const renovar = () =>
        ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              client_id: c.cliente,
              refresh_token: tokens.refresh_token,
            }),
          }),
          ambiente.relogio.agora(),
        );
      expect((await consultar()).status).toBe(401);
      expect((await renovar()).status).toBe(400);
      await ambiente.banco.conexoes.query(
        "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
        [pessoa.titular, c.cliente],
      );
      await c.obterCodigo(pessoa);
      expect((await consultar()).status).toBe(401);
      expect((await renovar()).status).toBe(400);
    } else {
      expect(resposta.status).toBe(400);
      await ambiente.banco.conexoes.query(
        "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
        [pessoa.titular, c.cliente],
      );
      await c.obterCodigo(pessoa);
      const repeticao = await ambiente.identidade.tratarAutorizacao(
        new Request(`${ORIGEM}/oauth/oauth2/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: c.cliente,
            refresh_token: antigo,
          }),
        }),
        ambiente.relogio.agora(),
      );
      expect(repeticao.status).toBe(400);
    }
  }
});

it("cinquenta corridas de troca e cinquenta de renovação não produzem acesso após revogação", async () => {
  const c = await preparar();
  for (const tipo of ["authorization_code", "refresh_token"] as const) {
    for (let tentativa = 0; tentativa < 50; tentativa++) {
      const pessoa = tentativa % 2 ? c.b : c.a;
      const volta = await c.obterCodigo(pessoa, "openid offline_access");
      const codigo = volta.searchParams.get("code") ?? "";
      let corpo: URLSearchParams;
      if (tipo === "authorization_code") {
        corpo = new URLSearchParams({
          grant_type: tipo,
          client_id: c.cliente,
          redirect_uri: c.retorno,
          code: codigo,
          code_verifier: "x".repeat(64),
        });
      } else {
        const inicial = await c.trocar(codigo);
        expect(inicial.status).toBe(200);
        const token = ((await inicial.json()) as { refresh_token: string }).refresh_token;
        corpo = new URLSearchParams({
          grant_type: tipo,
          client_id: c.cliente,
          refresh_token: token,
        });
      }
      const enviar = () =>
        ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: corpo,
          }),
          ambiente.relogio.agora(),
        );
      const [resposta] = await Promise.all([
        enviar(),
        ambiente.banco.conexoes.query(
          "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
          [pessoa.titular, c.cliente, ambiente.relogio.agora()],
        ),
      ]);
      let tokens: { access_token: string; refresh_token: string } | null = null;
      if (resposta.status === 200)
        tokens = (await resposta.json()) as { access_token: string; refresh_token: string };
      else expect(resposta.status).toBe(400);
      const testarTokens = async () => {
        if (!tokens) return;
        const consulta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
            headers: { authorization: `Bearer ${tokens.access_token}` },
          }),
        );
        expect(consulta.status).toBe(401);
        const renovacao = await ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              client_id: c.cliente,
              refresh_token: tokens.refresh_token,
            }),
          }),
          ambiente.relogio.agora(),
        );
        expect(renovacao.status).toBe(400);
      };
      await testarTokens();
      await ambiente.banco.conexoes.query(
        "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
        [pessoa.titular, c.cliente],
      );
      await c.obterCodigo(pessoa);
      await testarTokens();
    }
  }
}, 120_000);

it("renovação parada antes do INSERT não recupera acesso após revogação", async () => {
  const c = await preparar();
  const trava = await ambiente.banco.conexoes.connect();
  await ambiente.comoAdmin(
    `CREATE FUNCTION identity.cor2_parar_refresh() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(963852741); RETURN NEW; END $$; CREATE TRIGGER cor2_parar_refresh BEFORE INSERT ON identity."oauthRefreshToken" FOR EACH ROW EXECUTE FUNCTION identity.cor2_parar_refresh()`,
  );
  try {
    for (const pessoa of [c.a, c.b]) {
      const volta = await c.obterCodigo(pessoa, "openid offline_access");
      const inicial = await c.trocar(volta.searchParams.get("code") ?? "");
      expect(inicial.status).toBe(200);
      const anterior = ((await inicial.json()) as { refresh_token: string }).refresh_token;
      await trava.query("SELECT pg_advisory_lock(963852741)");
      let operacao: Promise<Response> | undefined;
      try {
        operacao = ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              client_id: c.cliente,
              refresh_token: anterior,
            }),
          }),
          ambiente.relogio.agora(),
        );
        await vi.waitFor(
          async () => {
            const [linha] = await ambiente.comoAdmin<{ parado: boolean }>(
              "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 963852741 AND NOT granted) AS parado",
            );
            expect(linha?.parado).toBe(true);
          },
          { timeout: 5000, interval: 20 },
        );
        await ambiente.banco.conexoes.query(
          "UPDATE identity.authorized_client SET revoked_at = $3 WHERE owner_id = $1 AND client_id = $2",
          [pessoa.titular, c.cliente, ambiente.relogio.agora()],
        );
      } finally {
        await trava.query("SELECT pg_advisory_unlock(963852741)");
      }
      expect(operacao).toBeDefined();
      const resposta = await operacao;
      expect(resposta?.status).toBe(200);
      const tokens = (await resposta?.json()) as { access_token: string; refresh_token: string };
      const consultar = () =>
        ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
            headers: { authorization: `Bearer ${tokens.access_token}` },
          }),
        );
      const renovar = () =>
        ambiente.identidade.tratarAutorizacao(
          new Request(`${ORIGEM}/oauth/oauth2/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              client_id: c.cliente,
              refresh_token: tokens.refresh_token,
            }),
          }),
          ambiente.relogio.agora(),
        );
      expect((await consultar()).status).toBe(401);
      expect((await renovar()).status).toBe(400);
      await ambiente.banco.conexoes.query(
        "UPDATE identity.authorized_client SET revoked_at = NULL WHERE owner_id = $1 AND client_id = $2",
        [pessoa.titular, c.cliente],
      );
      await c.obterCodigo(pessoa);
      expect((await consultar()).status).toBe(401);
      expect((await renovar()).status).toBe(400);
    }
  } finally {
    await trava.query("SELECT pg_advisory_unlock_all()");
    trava.release();
    await ambiente.comoAdmin(
      'DROP TRIGGER IF EXISTS cor2_parar_refresh ON identity."oauthRefreshToken"; DROP FUNCTION IF EXISTS identity.cor2_parar_refresh()',
    );
  }
}, 30000);

it("erro interno da biblioteca registra apenas tipo e código, sem detalhe no console", async () => {
  const { inspect } = await import("node:util");
  const c = await preparar();
  const volta = await c.obterCodigo(c.a);
  const chamadas: unknown[][] = [];
  const erros = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    chamadas.push(args);
  });
  const avisos = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    chamadas.push(args);
  });
  const logs = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    chamadas.push(args);
  });
  await ambiente.comoAdmin(
    `CREATE FUNCTION identity.cor2_erro_marcador() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha sintética' USING ERRCODE = '23514', DETAIL = 'MARCA_COR2_ERRO_INTERNO'; END $$; CREATE TRIGGER cor2_erro_marcador BEFORE INSERT ON identity."oauthAccessToken" FOR EACH ROW EXECUTE FUNCTION identity.cor2_erro_marcador()`,
  );
  try {
    const resposta = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(resposta.status).toBe(500);
    expect(await resposta.text()).not.toContain("MARCA_COR2_ERRO_INTERNO");
    const saida = inspect(chamadas, { depth: 8 });
    expect(saida).not.toContain("MARCA_COR2_ERRO_INTERNO");
    expect(saida).toContain("23514");
  } finally {
    await ambiente.comoAdmin(
      'DROP TRIGGER IF EXISTS cor2_erro_marcador ON identity."oauthAccessToken"; DROP FUNCTION IF EXISTS identity.cor2_erro_marcador()',
    );
    erros.mockRestore();
    avisos.mockRestore();
    logs.mockRestore();
  }
});

it("recusa renovação quando a sessão expirou para ambas as contas", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const troca = await c.trocar(volta.searchParams.get("code") ?? "");
    expect(troca.status).toBe(200);
    const token = ((await troca.json()) as { refresh_token: string }).refresh_token;
    await ambiente.banco.conexoes.query(
      'UPDATE identity."session" SET "expiresAt" = $2 WHERE "userId" = $1',
      [pessoa.titular, "2020-01-01T00:00:00Z"],
    );
    const resposta = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: c.cliente,
          refresh_token: token,
        }),
      }),
      ambiente.relogio.agora(),
    );
    expect(resposta.status).toBe(400);
  }
});

it("restringe escopos a openid e offline_access", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const parametros = c.parametros();
    parametros.set("scope", "openid profile");
    const resposta = await c.pedir(parametros, pessoa);
    expect(resposta.headers.get("location") ?? "").not.toContain("/oauth/aceite");
  }
});

it("recusa corpo inválido na entrada e no aceite", async () => {
  const c = await preparar();
  const semSessao = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${c.parametros()}`),
    ambiente.relogio.agora(),
  );
  const entrada = new URL(semSessao.headers.get("location") ?? "", ORIGEM);
  const acesso = await c.pedir(c.parametros(), c.a);
  const aceite = new URL(acesso.headers.get("location") ?? "", ORIGEM);
  for (const [url, tratar] of [
    [entrada, ambiente.identidade.tratarEntrada],
    [aceite, ambiente.identidade.tratarAceite],
  ] as const) {
    const resposta = await tratar(
      new Request(url, {
        method: "POST",
        headers: { origin: ORIGEM, cookie: c.a.cookie, "content-type": "text/plain" },
        body: "incorreto",
      }),
    );
    expect(resposta.status).toBe(400);
  }
});

it("biblioteca recusa caminhos de cadastro e criação de cliente diretamente", async () => {
  const c = await preparar();
  const casos = [
    {
      caminho: "/oauth/sign-up/email",
      body: { name: "Sintético", email: "novo@exemplo.invalid", password: "senha-sintetica" },
    },
    {
      caminho: "/oauth/oauth2/create-client",
      body: { client_name: "Cliente", redirect_uris: ["https://novo.exemplo.invalid/retorno"] },
    },
  ];
  for (const caso of casos) {
    const resposta = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}${caso.caminho}`, {
        method: "POST",
        headers: { cookie: c.a.cookie, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(caso.body),
      }),
      ambiente.relogio.agora(),
    );
    expect(resposta.status).toBe(404);
  }
});

it("informa que o cliente quer manter o acesso quando pede offline_access", async () => {
  const c = await preparar();
  const parametros = c.parametros();
  parametros.set("scope", "openid offline_access");
  const resposta = await c.pedir(parametros, c.a);
  const pagina = await ambiente.identidade.tratarAceite(
    new Request(new URL(resposta.headers.get("location") ?? "", ORIGEM), {
      headers: { cookie: c.a.cookie },
    }),
  );
  expect(await pagina.text()).toContain("manter o acesso");
});

it("aceite recusa quando a versão muda enquanto espera o bloqueio", async () => {
  const c = await preparar();
  const pedido = await c.pedir(c.parametros(), c.a);
  const pagina = new URL(pedido.headers.get("location") ?? "", ORIGEM);
  const exibida = await ambiente.identidade.tratarAceite(
    new Request(pagina, { headers: { cookie: c.a.cookie } }),
  );
  const html = await exibida.text();
  const assinatura = html.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  expect(assinatura).not.toBe("");
  const trava = await ambiente.banco.conexoes.connect();
  try {
    await trava.query("BEGIN");
    await trava.query(
      "SELECT 1 FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2 FOR UPDATE",
      [c.a.titular, c.cliente],
    );
    const operacao = ambiente.identidade.tratarAceite(
      new Request(pagina, {
        method: "POST",
        headers: {
          cookie: c.a.cookie,
          origin: ORIGEM,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
      }),
    );
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ parado: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'SELECT version, generation, revoked_at FROM identity.authorized_client%') AS parado",
        );
        expect(linha?.parado).toBe(true);
      },
      { timeout: 4000, interval: 20 },
    );
    await trava.query(
      "UPDATE identity.authorized_client SET channel = channel WHERE owner_id = $1 AND client_id = $2",
      [c.a.titular, c.cliente],
    );
    await trava.query("COMMIT");
    expect((await operacao).status).toBe(409);
    const [aprovadas] = await ambiente.comoAdmin<{ total: string }>(
      "SELECT count(*)::text AS total FROM identity.approved_client_capability WHERE owner_id = $1 AND client_id = $2",
      [c.a.titular, c.cliente],
    );
    expect(aprovadas?.total).toBe("0");
  } finally {
    await trava.query("ROLLBACK");
    trava.release();
  }
}, 20000);

it("recusa renovação com outro client_id no corpo mesmo com autenticação válida", async () => {
  const c = await preparar();
  const segredo = "segredo-sintetico-do-cliente";
  await ambiente.banco.conexoes.query(
    'UPDATE identity."oauthClient" SET "tokenEndpointAuthMethod" = $2, "clientSecret" = $3 WHERE "clientId" = $1',
    [c.cliente, "client_secret_basic", createHash("sha256").update(segredo).digest("base64url")],
  );
  for (const pessoa of [c.a, c.b]) {
    const volta = await c.obterCodigo(pessoa, "openid offline_access");
    const basic = `Basic ${Buffer.from(`${c.cliente}:${segredo}`).toString("base64")}`;
    const troca = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { authorization: basic, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: c.cliente,
          redirect_uri: c.retorno,
          code: volta.searchParams.get("code") ?? "",
          code_verifier: "x".repeat(64),
        }),
      }),
      ambiente.relogio.agora(),
    );
    expect(troca.status).toBe(200);
    const token = ((await troca.json()) as { refresh_token: string }).refresh_token;
    const saida = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/sign-out`, {
        method: "POST",
        headers: { cookie: pessoa.cookie, origin: ORIGEM },
      }),
      ambiente.relogio.agora(),
    );
    expect(saida.status).toBe(200);
    const renovacao = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { authorization: basic, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: c.outro,
          refresh_token: token,
        }),
      }),
      ambiente.relogio.agora(),
    );
    expect(renovacao.status).toBe(400);
  }
});

it("retorno trocado na tela de aceite não entra em form-action", async () => {
  const c = await preparar();
  for (const pessoa of [c.a, c.b]) {
    const pedido = await c.pedir(c.parametros(), pessoa);
    const pagina = new URL(pedido.headers.get("location") ?? "", ORIGEM);
    const trocado = new URL(pagina);
    trocado.searchParams.set("redirect_uri", "https://outro.exemplo.invalid/retorno");
    const acrescentado = new URL(`${pagina}&redirect_uri=https%3A%2F%2Foutro.exemplo.invalid%2Fx`);
    for (const forjada of [trocado, acrescentado]) {
      const resposta = await ambiente.identidade.tratarAceite(
        new Request(forjada, { headers: { cookie: pessoa.cookie } }),
      );
      expect(resposta.status).toBe(400);
      expect(resposta.headers.get("content-security-policy")).toBeNull();
    }
  }
});

it.each([
  ["loopback", "http://[::1]/retorno", "http://[::1]:43000/retorno"],
  ["IPv4 embutido", "https://[::ffff:127.0.0.1]/retorno", "https://[::ffff:127.0.0.1]/retorno"],
  ["comum", "https://[2001:db8::1]/retorno", "https://[2001:db8::1]/retorno"],
])(
  "recusa o aceite com retorno em IPv6 %s, que a política do navegador não nomeia",
  async (_, cadastrado, pedido) => {
    const c = await preparar();
    await ambiente.banco.conexoes.query(
      `UPDATE identity."oauthClient" SET "redirectUris" = $2::jsonb, "applicationType" = 'native' WHERE "clientId" = $1`,
      [c.cliente, JSON.stringify([cadastrado])],
    );
    for (const pessoa of [c.a, c.b]) {
      const params = c.parametros();
      params.set("redirect_uri", pedido);
      const autorizacao = await c.pedir(params, pessoa);
      const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
      expect(pagina.pathname).toBe("/oauth/aceite");
      for (const method of ["GET", "POST"]) {
        const resposta = await ambiente.identidade.tratarAceite(
          new Request(pagina, { method, headers: { cookie: pessoa.cookie, origin: ORIGEM } }),
        );
        expect(resposta.status).toBe(400);
        expect(await resposta.text()).toContain("127.0.0.1");
      }
    }
  },
);
