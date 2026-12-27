import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as confirmar } from "../app/api/confirmar-email/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as reenviar } from "../app/api/reenviar-confirmacao/route.ts";
import { POST as trocar } from "../app/api/trocar-email/route.ts";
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

async function criarContaSintetica() {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const resposta = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email,
    senha: "trilha-sintetica-original",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(resposta.status).toBe(200);
  const titular = (await resposta.json()).data.conta as string;
  const cookie = resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  return { titular, cookie, email };
}

it("só a sessão titular confirma o link, mesmo em dois cliques", async () => {
  const a = await criarContaSintetica();
  const b = await criarContaSintetica();
  expect((await enviar(reenviar, {}, a.cookie, a.titular)).status).toBe(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const mensagem = montagem()
    .caixaDeEmail?.retirar(a.email)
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
  const estados = await ambiente.comoAdmin<{ id: string; confirmado: boolean }>(
    'SELECT id, "emailVerified" AS confirmado FROM identity."user" WHERE id = ANY($1::uuid[])',
    [[a.titular, b.titular]],
  );
  expect(estados.find((estado) => estado.id === a.titular)?.confirmado).toBe(true);
  expect(estados.find((estado) => estado.id === b.titular)?.confirmado).toBe(false);
});

it("troca exige senha e só aplica o novo endereço depois de confirmado", async () => {
  const antigo = `${crypto.randomUUID()}@exemplo.invalid`;
  const novo = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "trilha-sintetica-original";
  const criada = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email: antigo,
    senha,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(criada.status).toBe(200);
  const conta = (await criada.json()).data.conta as string;
  const cookie = criada.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    conta,
  ]);
  expect(
    (await enviar(trocar, { email: novo, senhaAtual: "senha-errada" }, cookie, conta)).status,
  ).toBe(403);
  expect((await enviar(trocar, { email: novo, senhaAtual: senha }, cookie, conta)).status).toBe(
    200,
  );
  const [antes] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [conta],
  );
  expect(antes?.email).toBe(antigo);
  expect((await enviar(reenviar, {}, cookie, conta)).status).toBe(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const mensagem = montagem()
    .caixaDeEmail?.retirar(novo)
    .find((m) => m.tipo === "confirmacao");
  if (mensagem?.tipo !== "confirmacao") throw new Error("Falta confirmação do endereço novo.");
  const token = new URL(mensagem.link).hash.slice(1);
  expect((await enviar(confirmar, { token }, cookie, conta)).status).toBe(200);
  const [depois] = await ambiente.comoAdmin<{ email: string; verificado: boolean }>(
    'SELECT email, "emailVerified" AS verificado FROM identity."user" WHERE id = $1',
    [conta],
  );
  expect(depois).toEqual({ email: novo, verificado: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(
    montagem()
      .caixaDeEmail?.retirar(antigo)
      .some((m) => m.tipo === "email_trocado"),
  ).toBe(true);
});

it("pedido de troca responde igual para endereço livre ou ocupado", async () => {
  const senha = "trilha-sintetica-original";
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const criada = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email,
    senha,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  const conta = (await criada.json()).data.conta as string;
  const cookie = criada.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  const ocupada = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [ocupada.titular],
  );
  if (!perfil) throw new Error("Falta conta sintética.");
  const primeira = await enviar(trocar, { email: perfil.email, senhaAtual: senha }, cookie, conta);
  const segunda = await enviar(
    trocar,
    { email: `${crypto.randomUUID()}@exemplo.invalid`, senhaAtual: senha },
    cookie,
    conta,
  );
  expect([primeira.status, await primeira.json()]).toEqual([segunda.status, await segunda.json()]);
});
