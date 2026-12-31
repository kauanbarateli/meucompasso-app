import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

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
  await montagem().assentarEntregas();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

async function conta() {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  const resposta = await cadastrar(
    new Request(`${ORIGEM}/api/conta`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({
        nome: "Pessoa sintética",
        email: `${crypto.randomUUID()}@exemplo.invalid`,
        senha: "trilha-sintetica-original",
        fuso: "UTC",
        aceite: textosAtuais(),
      }),
    }),
  );
  expect(resposta.status).toBe(200);
  const titular = (await resposta.json()).data.conta as string;
  const cookie = resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("LIMITE_CONTA_NOVA_GRAVACOES_DIA", "2");
  return { titular, cookie };
}

function comando() {
  return {
    contract: "sync/v1",
    command: "criarTarefa",
    operation_id: crypto.randomUUID(),
    entity_id: crypto.randomUUID(),
    observed_version: null,
    after: null,
    created_at: new Date().toISOString(),
    changes: {
      title: { next: "Tarefa sintética" },
      description: { next: "" },
      due_on: { next: null },
    },
  };
}

async function enviar(pessoa: { titular: string; cookie: string }, dados: object) {
  return montagem().api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/json",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify(dados),
    }),
  );
}

it("conta nova aceita duas gravações, repete recibo e limita a terceira", async () => {
  const pessoa = await conta();
  const primeiro = comando();
  expect((await enviar(pessoa, primeiro)).status).toBe(200);
  expect((await enviar(pessoa, comando())).status).toBe(200);
  expect((await enviar(pessoa, primeiro)).status).toBe(200);
  const recusada = await enviar(pessoa, comando());
  expect(recusada.status).toBe(429);
  const corpo = await recusada.json();
  expect(corpo.error.code).toBe("limite_gravacoes_conta_nova");
  expect(corpo.error.message).toMatch(/limite diário de gravações.*em até [1-9][0-9]* minutos?\./);
  await ambiente.comoAdmin(
    "UPDATE accounts SET created_at = clock_timestamp() - interval '8 days' WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect((await enviar(pessoa, comando())).status).toBe(200);
});

it("gravações concorrentes da conta nova não ultrapassam o teto", async () => {
  const pessoa = await conta();
  const respostas = await Promise.all(Array.from({ length: 5 }, () => enviar(pessoa, comando())));
  expect(respostas.map((resposta) => resposta.status).sort()).toEqual([200, 200, 429, 429, 429]);
});
