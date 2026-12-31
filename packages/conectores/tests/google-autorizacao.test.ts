import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { criarAutorizadorGoogle } from "../google/autorizacao.ts";

const RETORNO = "https://app.exemplo.invalid/api/conexoes/google/retorno";
const TOKEN = "https://oauth2.googleapis.com/token";
const USUARIO = "https://openidconnect.googleapis.com/v1/userinfo";
const AGENDA = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";

const AGORA = 1_800_000_000_000;
const NONCE = createHash("sha256").update("verificador-sintetico").digest("base64url");

function tokenDeIdentidade(claims: Record<string, unknown> = {}) {
  const codificar = (valor: object) => Buffer.from(JSON.stringify(valor)).toString("base64url");
  return [
    codificar({ alg: "RS256", typ: "JWT" }),
    codificar({
      iss: "https://accounts.google.com",
      aud: "cliente-sintetico",
      sub: "conta-permanente",
      email: "atualizado@exemplo.invalid",
      exp: AGORA / 1000 + 3600,
      nonce: NONCE,
      ...claims,
    }),
    Buffer.from("assinatura-sintetica-de-resposta-direta").toString("base64url"),
  ].join(".");
}

function google(transportar: (pedido: Request) => Promise<Response>) {
  return criarAutorizadorGoogle({
    cliente: "cliente-sintetico",
    segredo: "segredo-sintetico-do-cliente",
    agora: () => AGORA,
    transportar,
  });
}

it("abre o consentimento da Agenda com estado, PKCE e acesso offline", () => {
  const transport = vi.fn<(pedido: Request) => Promise<Response>>();
  const autorizador = google(transport);
  const url = new URL(
    autorizador.enderecoDeAutorizacao({
      retorno: RETORNO,
      estado: "estado-sintetico",
      desafio: "desafio-sintetico",
      escopos: [AGENDA, "https://www.googleapis.com/auth/calendar.events"],
    }),
  );

  expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    response_type: "code",
    client_id: "cliente-sintetico",
    redirect_uri: RETORNO,
    state: "estado-sintetico",
    code_challenge: "desafio-sintetico",
    nonce: "desafio-sintetico",
    code_challenge_method: "S256",
    access_type: "offline",
    scope: `openid email ${AGENDA}`,
  });
  expect(url.searchParams.has("client_secret")).toBe(false);
  expect(transport).not.toHaveBeenCalled();
});

it("lê o sub do ID token da troca sem consultar UserInfo", async () => {
  const transportar = vi.fn(async (pedido: Request) => {
    expect(pedido.url).toBe(TOKEN);
    expect(pedido.redirect).toBe("error");
    expect(pedido.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(await pedido.text()))).toMatchObject({
      code: "codigo-sintetico",
      code_verifier: "verificador-sintetico",
      client_secret: "segredo-sintetico-do-cliente",
      grant_type: "authorization_code",
      redirect_uri: RETORNO,
    });
    return Response.json({
      access_token: "acesso-sintetico",
      refresh_token: "renovacao-sintetica",
      expires_in: 3600,
      scope: "openid https://www.googleapis.com/auth/userinfo.email",
      id_token: tokenDeIdentidade(),
    });
  });

  await expect(
    google(transportar).trocar(
      { codigo: "codigo-sintetico", verificador: "verificador-sintetico", retorno: RETORNO },
      new AbortController().signal,
    ),
  ).resolves.toEqual({
    situacao: "concedido",
    identidade: { id: "conta-permanente", rotulo: "atualizado@exemplo.invalid" },
    escopos: ["openid", "https://www.googleapis.com/auth/userinfo.email"],
    acesso: "acesso-sintetico",
    renovacao: "renovacao-sintetica",
    validadeSegundos: 3600,
  });
});

it.each([
  ["emissor inesperado", tokenDeIdentidade({ iss: "https://outro.exemplo.invalid" })],
  ["destinatário errado", tokenDeIdentidade({ aud: "outro-cliente", azp: "cliente-sintetico" })],
  ["destinatários sem apresentador", tokenDeIdentidade({ aud: ["cliente-sintetico", "outro"] })],
  ["prazo vencido", tokenDeIdentidade({ exp: AGORA / 1000 })],
  ["vigência futura", tokenDeIdentidade({ nbf: AGORA / 1000 + 1 })],
  ["sem sub", tokenDeIdentidade({ sub: undefined })],
  ["nonce diferente", tokenDeIdentidade({ nonce: "outro" })],
  ["sem nonce", tokenDeIdentidade({ nonce: undefined })],
  ["sem ID token", undefined],
])("entrega a credencial sem atribuí-la a uma conta com %s", async (_caso, idToken) => {
  const transportar = vi.fn<(pedido: Request) => Promise<Response>>().mockResolvedValueOnce(
    Response.json({
      access_token: "acesso-sintetico",
      refresh_token: "renovacao-sintetica",
      expires_in: 3600,
      scope: "openid email",
      id_token: idToken,
    }),
  );

  await expect(
    google(transportar).trocar(
      { codigo: "codigo-sintetico", verificador: "verificador-sintetico", retorno: RETORNO },
      new AbortController().signal,
    ),
  ).resolves.toEqual({
    situacao: "identidade_indisponivel",
    acesso: "acesso-sintetico",
    renovacao: "renovacao-sintetica",
    validadeSegundos: 3600,
  });
  expect(transportar).toHaveBeenCalledTimes(1);
});

it("renova com acesso offline e interpreta somente invalid_grant como fim da renovação", async () => {
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ access_token: "acesso-novo", expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ error: "invalid_grant" }, { status: 400 }))
    .mockResolvedValueOnce(
      Response.json(
        { error: "temporario", error_description: "renovacao-secreta" },
        { status: 503 },
      ),
    );
  const autor = google(transportar);
  const sinal = new AbortController().signal;

  await expect(autor.renovar("renovacao-sintetica", sinal)).resolves.toEqual({
    situacao: "renovado",
    acesso: "acesso-novo",
    renovacao: null,
    validadeSegundos: 3600,
  });
  const pedido = transportar.mock.calls[0]?.[0];
  expect(pedido?.url).toBe(TOKEN);
  expect(Object.fromEntries(new URLSearchParams(await pedido?.text()))).toMatchObject({
    grant_type: "refresh_token",
    refresh_token: "renovacao-sintetica",
  });
  await expect(autor.renovar("renovacao-sintetica", sinal)).resolves.toEqual({
    situacao: "precisa_reconectar",
    motivo: "expirada",
  });
  await expect(autor.renovar("renovacao-secreta", sinal)).rejects.toEqual(
    new Error("Não foi possível renovar o acesso do Google."),
  );
});

it("espera o Google recusar o acesso antes de dar a revogação como concluída", async () => {
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(Response.json({ sub: "conta-sintetica" }))
    .mockResolvedValueOnce(Response.json({ error: "invalid_token" }, { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  const autor = google(transportar);
  const credencial = { acesso: "acesso-sintetico", renovacao: "renovacao-sintetica" };
  const sinal = new AbortController().signal;

  await expect(autor.revogar(credencial, sinal)).rejects.toEqual(
    new Error("Não foi possível confirmar a revogação no Google."),
  );
  await expect(autor.revogar(credencial, sinal)).resolves.toBeUndefined();
  expect(transportar.mock.calls.filter(([pedido]) => pedido.url === USUARIO)).toHaveLength(2);
  const revogacoes = transportar.mock.calls
    .map(([pedido]) => pedido)
    .filter(({ method }) => method === "POST");
  expect(revogacoes.map(({ url }) => url)).toEqual(
    Array(3).fill("https://oauth2.googleapis.com/revoke"),
  );
  const corpos = await Promise.all(
    revogacoes.map(async (pedido) => new URLSearchParams(await pedido.text()).get("token")),
  );
  expect(corpos).toEqual(["renovacao-sintetica", "renovacao-sintetica", "acesso-sintetico"]);
});

it("só inclui a escrita limitada à agenda própria quando ela é pedida", async () => {
  const { escoposDeAutorizacaoGoogle } = await import("../google/autorizacao.ts");
  const leitura = "https://www.googleapis.com/auth/calendar.events.readonly";
  const propria = "https://www.googleapis.com/auth/calendar.events.owned";
  expect(escoposDeAutorizacaoGoogle([leitura])).toEqual(["openid", "email", leitura]);
  expect(escoposDeAutorizacaoGoogle([leitura, propria])).toEqual([
    "openid",
    "email",
    leitura,
    propria,
  ]);
  expect(
    escoposDeAutorizacaoGoogle(["https://www.googleapis.com/auth/calendar.events"]),
  ).not.toContain("https://www.googleapis.com/auth/calendar.events");
});

it("só pede drive.file quando solicitado e aceita dica de conta sem tomá-la como identidade", () => {
  const url = new URL(
    google(vi.fn<(pedido: Request) => Promise<Response>>()).enderecoDeAutorizacao({
      retorno: RETORNO,
      estado: "estado-sintetico",
      desafio: "desafio-sintetico",
      escopos: ["https://www.googleapis.com/auth/drive.file"],
      dicaDeConta: "sub-sintetico",
    }),
  );
  expect(url.searchParams.get("scope")).toBe(
    "openid email https://www.googleapis.com/auth/drive.file",
  );
  expect(url.searchParams.get("login_hint")).toBe("sub-sintetico");
  expect(url.searchParams.get("nonce")).toBe("desafio-sintetico");
});
