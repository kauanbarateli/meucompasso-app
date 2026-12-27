import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as confirmar } from "../app/api/confirmar-email/route.ts";
import { POST as reenviar } from "../app/api/reenviar-confirmacao/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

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
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});
function enviar(rota: (r: Request) => Promise<Response>, corpo: object, cookie = "", conta = "") {
  return rota(
    new Request(`${ORIGEM}/api/confirmar-email`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/json",
        ...(cookie && { cookie }),
        ...(conta && { "x-app-account": conta }),
      },
      body: JSON.stringify(corpo),
    }),
  );
}

it("só a sessão titular confirma o link, mesmo em dois cliques", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [a.titular],
  );
  if (!perfil) throw new Error("Falta conta sintética.");
  expect((await enviar(reenviar, {}, a.cookie, a.titular)).status).toBe(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const mensagem = montagem()
    .caixaDeEmail?.retirar(perfil.email)
    .find((m) => m.tipo === "confirmacao");
  if (mensagem?.tipo !== "confirmacao") throw new Error("Falta e-mail sintético.");
  const token = new URL(mensagem.link).hash.slice(1);
  const semSessao = await enviar(confirmar, { token });
  const outra = await enviar(confirmar, { token }, b.cookie, b.titular);
  expect(semSessao.status).toBe(400);
  expect(outra.status).toBe(400);
  expect(await semSessao.json()).toEqual(await outra.json());
  const respostas = await Promise.all([
    enviar(confirmar, { token }, a.cookie, a.titular),
    enviar(confirmar, { token }, a.cookie, a.titular),
  ]);
  expect(respostas.map((r) => r.status)).toEqual([200, 200]);
  expect((await a.consulta("minhaConta")).corpo.data.emailConfirmado).toBe(true);
  expect((await b.consulta("minhaConta")).corpo.data.emailConfirmado).toBe(false);
});
