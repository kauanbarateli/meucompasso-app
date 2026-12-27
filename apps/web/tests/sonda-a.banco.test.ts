/**
 * REV-TB02-03 · sonda A. Copiar para apps/web/tests/.
 * O pareamento inteiro pelas rotas publicadas (/oauth/* e /api/v1/timbro/*), sem montar uma
 * identidade própria no teste. Em 12c1a15d a tela de aceite deve responder 403.
 */
import { createHash, randomBytes } from "node:crypto";
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const RETORNO = "http://127.0.0.1:43111/retorno";
const VERIFICADOR = randomBytes(48).toString("base64url");

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it("a pessoa pareia o Timbro pelas rotas publicadas e a consulta curta responde", async () => {
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const timbro = await import("../app/api/v1/timbro/[...caminho]/route.ts");
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const cookie = pessoa.cookie;
  const pedido = new URLSearchParams({
    response_type: "code",
    client_id: "timbro",
    redirect_uri: RETORNO,
    scope: "openid offline_access",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update(VERIFICADOR).digest("base64url"),
    code_challenge_method: "S256",
  });
  const inicio = await GET(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${pedido}`, { headers: { cookie } }),
  );
  const pagina = new URL(inicio.headers.get("location") ?? "", ORIGEM);
  expect(pagina.pathname).toBe("/oauth/aceite");

  const tela = await GET(new Request(pagina, { headers: { cookie } }));
  const html = await tela.text();
  expect(tela.status, html).toBe(200);
  expect(html).toContain("áudio");
  expect(html).not.toContain("Cofre");
  const assinatura = html.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  const aceite = await POST(
    new Request(pagina, {
      method: "POST",
      headers: { cookie, origin: ORIGEM },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
  expect(aceite.status).toBe(303);
  const volta = new URL(aceite.headers.get("location") ?? "");
  expect(volta.origin + volta.pathname).toBe(RETORNO);
  expect(volta.searchParams.get("state")).toBe("estado-sintetico");

  const troca = await POST(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "timbro",
        grant_type: "authorization_code",
        code: volta.searchParams.get("code") ?? "",
        redirect_uri: RETORNO,
        code_verifier: VERIFICADOR,
        installation_id: randomBytes(32).toString("base64url"),
        device_name: "Aparelho sintético",
        app_version: "0.1.0",
      }),
    }),
  );
  expect(troca.status).toBe(200);
  const tokens = (await troca.json()) as Record<string, string>;
  expect(tokens.account).toBe(pessoa.titular);
  expect(tokens.device_id).toMatch(/^[A-Za-z0-9_-]{43}$/);

  const conta = await timbro.GET(
    new Request(`${ORIGEM}/api/v1/timbro/account`, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(conta.status).toBe(200);
});
