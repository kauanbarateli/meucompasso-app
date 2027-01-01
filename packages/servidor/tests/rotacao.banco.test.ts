/**
 * A troca do token de renovação: a folga de 60 segundos, o apagamento da cópia e o reuso, que
 * derruba só o aparelho em que aparece (ADR 0029).
 */
import { createHash } from "node:crypto";
import { instante } from "@app/base/tempo";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { type Entrada, mac } from "./aparelhos-apoio.ts";
import { abrirAnotacoes } from "./apoio.ts";
import { executorDe } from "./fila-apoio.ts";

let ambiente: Ambiente;
let app: ReturnType<typeof mac>;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  app = mac(ambiente);
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(() => ambiente?.fechar());

/** A janela é contada pelo relógio do processo: é ele que anda. */
function passar(segundos: number) {
  const agora = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(agora + segundos * 1000);
}

const entrar = async () => app.entrar(await ambiente.pessoa());

const copias = async (conta: string) =>
  (
    await ambiente.comoAdmin<{ total: number }>(
      `SELECT count(*)::int AS total FROM identity."oauthRefreshToken"
        WHERE "userId" = $1 AND "rotationReplayResponse" IS NOT NULL`,
      [conta],
    )
  )[0]?.total;

async function girar(entrada: Entrada) {
  const nova = await app.renovar(entrada.renovacao);
  expect(nova.status).toBe(200);
  return nova;
}

it("repetir a renovação dentro da janela devolve o mesmo par", async () => {
  const entrada = await entrar();
  const nova = await girar(entrada);

  passar(30);
  const repetida = await app.renovar(entrada.renovacao);

  expect(repetida).toEqual(nova);
  expect(await app.consultar(repetida.acesso)).toBe(200);
});

it("duas chamadas ao mesmo tempo com o token já trocado recebem o mesmo par", async () => {
  const entrada = await entrar();
  const nova = await girar(entrada);

  const juntas = await Promise.all([
    app.renovar(entrada.renovacao),
    app.renovar(entrada.renovacao),
  ]);

  expect(juntas).toEqual([nova, nova]);
});

it.each([
  ["a consulta com o acesso novo", (par: Entrada) => app.consultar(par.acesso)],
  ["a renovação com o token novo", (par: Entrada) => app.renovar(par.renovacao)],
])(
  "o primeiro uso do par novo, com %s, apaga a cópia e a repetição é recusada",
  async (_, usar) => {
    const entrada = await entrar();
    const nova = await girar(entrada);
    expect(await copias(entrada.conta)).toBe(1);

    await usar({ ...entrada, ...nova });

    const [antiga] = await ambiente.comoAdmin<{ copia: string | null }>(
      `SELECT "rotationReplayResponse" AS copia FROM identity."oauthRefreshToken" WHERE token = $1`,
      [createHash("sha256").update(entrada.renovacao).digest("base64url")],
    );
    expect(antiga).toEqual({ copia: null });
    // Dentro da janela e sem cópia: recusa, sem derrubar nada.
    expect(await app.renovar(entrada.renovacao)).toMatchObject({
      status: 400,
      erro: "invalid_grant",
    });
    expect(await app.consultar(nova.acesso)).toBe(200);
  },
);

it("usar o acesso antigo não apaga a cópia: o par novo ainda não foi usado", async () => {
  const entrada = await entrar();
  const nova = await girar(entrada);

  await app.consultar(entrada.acesso);

  expect(await app.renovar(entrada.renovacao)).toEqual(nova);
});

it("a limpeza diária apaga a cópia que sobrou fora da janela, e só ela", async () => {
  const [velha, recente] = [await entrar(), await entrar()];
  await girar(velha);
  await girar(recente);
  await ambiente.comoAdmin(
    `UPDATE identity."oauthRefreshToken" SET "rotationReplayExpiresAt" = now() - interval '1 second'
      WHERE "userId" = $1 AND revoked IS NOT NULL`,
    [velha.conta],
  );

  await executorDe(ambiente, {
    relogio: { agora: () => instante(new Date().toISOString()) },
  }).limpar();

  expect(await copias(velha.conta)).toBe(0);
  expect(await copias(recente.conta)).toBe(1);
  const [fora] = await ambiente.comoAdmin<{ total: number }>(
    `SELECT count(*)::int AS total FROM identity."oauthRefreshToken"
      WHERE "rotationReplayExpiresAt" < now() AND "rotationReplayResponse" IS NOT NULL`,
  );
  expect(fora?.total).toBe(0);
});

it("o reuso fora da janela derruba só o aparelho em que apareceu, entre dois Macs da pessoa", async () => {
  const pessoa = await ambiente.pessoa();
  const mesa = await app.entrar(pessoa);
  const mochila = await app.entrar(pessoa);
  const nova = await girar(mesa);

  passar(61);
  expect(await app.renovar(mesa.renovacao)).toMatchObject({ status: 400, erro: "invalid_grant" });

  expect(await app.consultar(nova.acesso)).toBe(401);
  expect((await app.renovar(nova.renovacao)).status).toBe(400);
  expect(await app.consultar(mochila.acesso)).toBe(200);
  expect((await app.renovar(mochila.renovacao)).status).toBe(200);
});

it("duas chamadas ao mesmo tempo com o token trocado, fora da janela, são recusadas", async () => {
  const pessoa = await ambiente.pessoa();
  const mesa = await app.entrar(pessoa);
  const mochila = await app.entrar(pessoa);
  await girar(mesa);

  passar(61);
  const juntas = await Promise.all([app.renovar(mesa.renovacao), app.renovar(mesa.renovacao)]);

  expect(juntas.map((resposta) => resposta.status)).toEqual([400, 400]);
  expect((await app.renovar(mochila.renovacao)).status).toBe(200);
});

it("o token roubado usado na janela recebe o mesmo par, e o acesso cai na renovação seguinte", async () => {
  const entrada = await entrar();
  // O Mac troca; quem copiou o token antigo o apresenta logo depois.
  const doMac = await girar(entrada);
  const doLadrao = await app.renovar(entrada.renovacao);
  expect(doLadrao).toEqual(doMac);

  // Uma hora depois, o Mac renova; o outro renova com o mesmo token, já trocado.
  passar(3600);
  const seguinte = await app.renovar(doMac.renovacao);
  expect(seguinte.status).toBe(200);
  passar(61);
  expect((await app.renovar(doLadrao.renovacao)).status).toBe(400);

  expect(await app.consultar(seguinte.acesso)).toBe(401);
  expect((await app.renovar(seguinte.renovacao)).status).toBe(400);
});

it("encerrado o aparelho dentro da janela, a repetição é recusada", async () => {
  const entrada = await entrar();
  await girar(entrada);

  await ambiente.identidade.aparelhos.encerrar(entrada.conta as never, "app-mac", entrada.aparelho);

  expect(await app.renovar(entrada.renovacao)).toMatchObject({
    status: 400,
    erro: "invalid_grant",
  });
});

it("o pedido de revogação da biblioteca não é atendido: ela derrubaria todos os Macs", async () => {
  const pessoa = await ambiente.pessoa();
  const mesa = await app.entrar(pessoa);
  const mochila = await app.entrar(pessoa);

  const resposta = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "app-mac",
        token: mesa.renovacao,
        token_type_hint: "refresh_token",
      }),
    }),
    ambiente.relogio.agora(),
  );

  expect(resposta.status).toBe(404);
  expect((await app.renovar(mochila.renovacao)).status).toBe(200);
});
