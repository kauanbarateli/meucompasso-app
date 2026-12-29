/** Remetente vazio desliga só o e-mail: o resto do serviço abre. Só dado sintético. */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET as entrada } from "../app/api/aplicativo/entrada/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
const registros: string[] = [];

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("EMAIL_REMETENTE", "");
  vi.spyOn(console, "log").mockImplementation((linha) => void registros.push(String(linha)));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const enviar = (rota: (pedido: Request) => Promise<Response>, caminho: string, dados: object) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );

it("com o remetente vazio, o cadastro abre e o diagnóstico diz o motivo", async () => {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const criada = await enviar(cadastrar, "conta", {
    nome: "Pessoa sintética",
    email,
    senha: "trilha-sintetica-original",
    fuso: "UTC",
    aceite: textosAtuais(),
  });
  const pedida = await enviar(recuperar, "recuperar-senha", { email });

  const deNinguem = await enviar(recuperar, "recuperar-senha", {
    email: `${crypto.randomUUID()}@exemplo.invalid`,
  });

  expect(criada.status).toBe(200);
  // Não promete link que não sai, e responde igual com conta e sem conta.
  expect([pedida.status, deNinguem.status]).toEqual([503, 503]);
  const resposta = await pedida.json();
  expect(resposta.error.code).toBe("sem_envio");
  expect(await deNinguem.json()).toEqual(resposta);
  expect(montagem().correio).toBeNull();
  expect(registros).toContainEqual(expect.stringContaining('"codigo":"remetente_invalido"'));
});

it("publicado sem provedor, o app fica sabendo antes de qualquer pedido", async () => {
  const perguntar = async () => {
    const cabecalhos = { "x-app-version": "0.1.0", "x-app-contract": "1" };
    const pedido = new Request(`${ORIGEM}/api/aplicativo/entrada`, { headers: cabecalhos });
    return (await (await entrada(pedido)).json()).data;
  };
  expect(await perguntar()).not.toHaveProperty("envio");

  vi.stubEnv("NODE_ENV", "production");
  expect((await perguntar()).envio).toBe("desligado");
  vi.stubEnv("NODE_ENV", "test");
});
