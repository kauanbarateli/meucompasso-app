/**
 * Encerrar a própria ligação como o serviço publicado recebe o pedido (ADR 0074): sem nada na
 * rede, mas com um corpo vazio presente. Passa pelos adaptadores do próprio Next e pela rota.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const exigir = createRequire(import.meta.url);
const { NodeNextRequest } = exigir("next/dist/server/base-http/node.js");
const { NextRequestAdapter, signalFromNodeResponse } = exigir(
  "next/dist/server/web/spec-extension/adapters/next-request.js",
);
const { addRequestMeta } = exigir("next/dist/server/request-meta.js");

const RETORNO = "http://127.0.0.1:43111/retorno";
const VERIFICADOR = randomBytes(48).toString("base64url");
let ambiente: Ambiente;
let porta = 0;
const servidor = createServer(async (entrada, saida) => {
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  addRequestMeta(entrada, "initURL", `${ORIGEM}${entrada.url}`);
  const pedido = NextRequestAdapter.fromNodeNextRequest(
    new NodeNextRequest(entrada),
    signalFromNodeResponse(saida),
  );
  const resposta = await (entrada.method === "POST" ? POST : GET)(pedido);
  saida.writeHead(resposta.status);
  saida.end();
});

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  porta = (servidor.address() as AddressInfo).port;
});
afterAll(async () => {
  servidor.close();
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it.each(["app-mac", "timbro"])(
  "%s encerra a própria ligação pela rota publicada",
  async (cliente) => {
    const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    const cookie = pessoa.cookie;
    const pedido = new URLSearchParams({
      response_type: "code",
      client_id: cliente,
      redirect_uri: RETORNO,
      scope: "openid offline_access",
      state: randomBytes(16).toString("base64url"),
      code_challenge: createHash("sha256").update(VERIFICADOR).digest("base64url"),
      code_challenge_method: "S256",
    });
    const inicio = await GET(
      new Request(`${ORIGEM}/oauth/oauth2/authorize?${pedido}`, { headers: { cookie } }),
    );
    const pagina = new URL(inicio.headers.get("location") ?? "", ORIGEM);
    const tela = await GET(new Request(pagina, { headers: { cookie } }));
    const html = await tela.text();
    expect(tela.status, html).toBe(200);
    const aceite = await POST(
      new Request(pagina, {
        method: "POST",
        headers: { cookie, origin: ORIGEM },
        body: new URLSearchParams({
          aceitar: "sim",
          permissoes_assinatura:
            html.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "",
        }),
      }),
    );
    const troca = await POST(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cliente,
          grant_type: "authorization_code",
          code: new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "",
          redirect_uri: RETORNO,
          code_verifier: VERIFICADOR,
          installation_id: randomBytes(32).toString("base64url"),
          device_name: "Aparelho sintético",
          app_version: "0.1.0",
        }),
      }),
    );
    expect(troca.status).toBe(200);
    const { access_token: acesso } = (await troca.json()) as Record<string, string>;

    const fim = await fetch(`http://127.0.0.1:${porta}/oauth/aparelho/encerrar`, {
      method: "POST",
      headers: { authorization: `Bearer ${acesso}` },
    });

    expect(fim.status).toBe(204);
    const [ligacao] = await ambiente.comoAdmin<{ ended_at: Date | null }>(
      "SELECT ended_at FROM identity.device WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, cliente],
    );
    expect(ligacao?.ended_at).not.toBeNull();
  },
);
