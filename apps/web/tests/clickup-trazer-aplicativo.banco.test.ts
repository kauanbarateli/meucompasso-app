/**
 * O caminho do aplicativo do Mac na montagem de verdade (ADR 0145): o acesso do aparelho leva a
 * chave à rota e a fila montada traz as tarefas. Só ClickUp simulado e dados fictícios.
 */
import { createHash, randomBytes } from "node:crypto";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as criar } from "../app/api/aplicativo/criar-conta/route.ts";
import { POST as autorizacao } from "../app/oauth/[...caminho]/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

vi.mock("next/server.js", async (original) => ({
  ...(await original<typeof import("next/server.js")>()),
  // Fora do Next não há "depois da resposta": o executor é acionado pelo teste.
  after: vi.fn(),
}));

let ambiente: Ambiente;
const semRede = vi.fn(() => Promise.reject(new Error("Chamada externa não esperada.")));

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("CONEXOES_CHAVES", `1:${randomBytes(32).toString("base64")}`);
  vi.stubGlobal("fetch", semRede);
  // No Next quem instala os provedores simulados é a instrumentação.
  const { register } = await import("../instrumentation.desenvolvimento.ts");
  await register();
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const RETORNO = "http://127.0.0.1:49152/retorno";

/** Cria a conta por dentro do aplicativo e devolve o acesso do aparelho. */
async function entrarPeloAplicativo() {
  const verificador = randomBytes(32).toString("base64url");
  const criada = await criar(
    new Request(`${ORIGEM}/api/aplicativo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-app-version": "0.1.0",
        "x-app-contract": "1",
      },
      body: JSON.stringify({
        nome: "Pessoa sintética",
        email: `${crypto.randomUUID()}@exemplo.invalid`,
        senha: "trilha-sintetica-original",
        fuso: "UTC",
        aceite: textosAtuais(),
        code_challenge: createHash("sha256").update(verificador).digest("base64url"),
      }),
    }),
  );
  const { codigo } = (await criada.json()).data;
  const par = await autorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: "app-mac",
        code: codigo,
        code_verifier: verificador,
        redirect_uri: RETORNO,
        installation_id: randomBytes(32).toString("base64url"),
        device_name: "Mac sintético",
        app_version: "0.1.0",
      }),
    }),
  );
  const { account, access_token } = (await par.json()) as {
    account: string;
    access_token: string;
  };
  return { titular: account, acesso: access_token };
}

it("com o acesso do aparelho, a chave conecta e as tarefas chegam sozinhas", async () => {
  const { titular, acesso } = await entrarPeloAplicativo();
  const app = montagem();

  const resposta = await app.rotasDeConexao.chave(
    new Request(`${ORIGEM}/api/conexoes/clickup/chave`, {
      method: "POST",
      headers: {
        // Como o app manda: sem cookie, sem dizer a conta.
        authorization: `Bearer ${acesso}`,
        origin: ORIGEM,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        chave: "pk_1_SINTETICA_FALSA",
        permissoes: ["consultar_tarefas", "alterar_tarefas"],
        trazer: true,
      }),
    }),
    "clickup",
  );
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toMatchObject({ situacao: "conectada" });
  const linhas = (tabela: string) =>
    ambiente.comoAdmin(`SELECT * FROM ${tabela} WHERE owner_id = $1`, [titular]);
  // Antes da fila: depois da carga, quem marca a conexão é o trabalho.
  expect(await linhas("connections")).toMatchObject([
    { service: "clickup", changed_channel: "mac" },
  ]);
  for (let volta = 0; volta < 3; volta++) await app.executor.executar();

  expect(await linhas("clickup_task_access")).toHaveLength(1);
  expect(semRede).not.toHaveBeenCalled();
});
