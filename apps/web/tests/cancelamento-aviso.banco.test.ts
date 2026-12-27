import { criarCancelamentoDeEmail } from "@app/servidor/email";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET, POST } from "../app/api/cancelar-avisos/route.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const SEGREDO = `1:${"s".repeat(43)}`;
let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("EMAIL_SEGREDO", SEGREDO);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it("um clique desliga apenas o e-mail de quem recebeu o código", async () => {
  const [a, b] = await Promise.all([ambiente.pessoa(), ambiente.pessoa()]);
  for (const pessoa of [a, b]) {
    const resultado = await pessoa.comando("criarPreferenciaDeAviso", {
      entity_id: ambiente.novoId(),
      changes: {
        item_type: { next: "contaapagar" },
        enabled: { next: true },
        email_enabled: { next: true },
      },
    });
    expect(resultado.corpo.receipt).toMatchObject({ result: "applied" });
  }
  const codigo = criarCancelamentoDeEmail(SEGREDO).emitir(a.titular, "contaapagar");
  const aberto = GET(new Request(`${ORIGEM}/api/cancelar-avisos?codigo=${codigo}`));
  expect(aberto.status).toBe(303);
  const [antes] = await ambiente.comoAdmin<{ enabled: boolean; email_enabled: boolean }>(
    "SELECT enabled, email_enabled FROM notice_types WHERE owner_id = $1 AND item_type = 'contaapagar'",
    [a.titular],
  );
  expect(antes).toEqual({ enabled: true, email_enabled: true });
  const pedir = (valor: string) =>
    POST(
      new Request(`${ORIGEM}/api/cancelar-avisos?codigo=${valor}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
    );
  expect((await pedir(codigo)).status).toBe(200);
  expect((await pedir(codigo)).status).toBe(200);
  const linhas = await ambiente.comoAdmin<{
    owner_id: string;
    enabled: boolean;
    email_enabled: boolean;
  }>(
    "SELECT owner_id, enabled, email_enabled FROM notice_types WHERE owner_id = ANY($1::uuid[]) ORDER BY owner_id",
    [[a.titular, b.titular]],
  );
  expect(linhas.find((linha) => linha.owner_id === a.titular)).toMatchObject({
    enabled: true,
    email_enabled: false,
  });
  expect(linhas.find((linha) => linha.owner_id === b.titular)).toMatchObject({
    enabled: true,
    email_enabled: true,
  });
  expect((await pedir(`${codigo}x`)).status).toBe(400);
});

it("recusa corpo grande e código inválido antes de ler o corpo", async () => {
  let lido = false;
  const corpo = new ReadableStream(
    {
      pull() {
        lido = true;
        throw new Error("não deve ler");
      },
    },
    { highWaterMark: 0 },
  );
  const invalido = new Request(`${ORIGEM}/api/cancelar-avisos?codigo=invalido`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: corpo,
    duplex: "half",
  } as RequestInit);
  expect((await POST(invalido)).status).toBe(400);
  expect(lido).toBe(false);
  const pessoa = await ambiente.pessoa();
  const codigo = criarCancelamentoDeEmail(SEGREDO).emitir(pessoa.titular, "contaapagar");
  const grande = new Request(`${ORIGEM}/api/cancelar-avisos?codigo=${codigo}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `List-Unsubscribe=One-Click&x=${"a".repeat(9000)}`,
  });
  expect((await POST(grande)).status).toBe(400);
});
