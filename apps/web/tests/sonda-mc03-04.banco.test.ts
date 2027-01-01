/** Regressões da revisão do MC03-04. */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { criarApiDaExclusao } from "../servidor/exclusao.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

const SENHA = "trilha-sintetica-original";
const ERRADA = "trilha-sintetica-errada";
let ambiente: Ambiente;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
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

const pedido = (
  caminho: string,
  corpo: object,
  rede: string,
  cabecalhos: Record<string, string> = {},
) =>
  new Request(`${ORIGEM}/api/${caminho}`, {
    method: "POST",
    headers: {
      origin: ORIGEM,
      "content-type": "application/json",
      "x-rede-confiavel": rede,
      ...cabecalhos,
    },
    body: JSON.stringify(corpo),
  });
const dados = (email: string) => ({
  nome: "Pessoa sintética",
  email,
  senha: SENHA,
  fuso: "UTC",
  aceite: textosAtuais(),
});

it("a rota de exclusão conta senha errada pela mesma sessão", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const criada = await cadastrar(pedido("conta", dados(email), "203.0.113.11"));
  expect(criada.status).toBe(200);
  const titular = (await criada.json()).data.conta as string;
  const cookie =
    criada.headers
      .getSetCookie()
      .find((item) => /better-auth[.]session_token=/.test(item))
      ?.split(";")[0] ?? "";
  const servico = montagem();
  const excluir = criarApiDaExclusao({
    ...servico,
    aceite: servico.fontes,
    exclusaoDisponivel: true,
  });
  const tentar = (senha: string) =>
    excluir(pedido("exclusao", { senha }, "203.0.113.11", { cookie, "x-app-account": titular }));
  for (let indice = 0; indice < 10; indice++) expect((await tentar(ERRADA)).status).toBe(403);
  expect((await tentar(ERRADA)).status).toBe(429);
});

it("com teto ligado, repetir o cadastro completa o acesso que ficou sem conta", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("TETO_CADASTROS_24H", "5");
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  try {
    // O acesso existe e a conta não: é o cadastro que parou entre as duas gravações.
    const acesso = await montagem().identidade.cadastrar({
      nome: "Pessoa sintética",
      email,
      senha: SENHA,
    });
    expect(acesso).not.toBeNull();
    const repetida = await cadastrar(pedido("conta", dados(email), "203.0.113.12"));
    expect(repetida.status).toBe(200);
    const [conta] = await ambiente.comoAdmin<{ timezone: string }>(
      "SELECT timezone FROM accounts WHERE owner_id = $1",
      [acesso?.titular],
    );
    expect(conta?.timezone).toBe("UTC");
  } finally {
    vi.stubEnv("TETO_CADASTROS_24H", "0");
  }
});

it("endereço mal escrito é recusado como credencial, e não como serviço fora do ar", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  const resposta = await entrar(
    pedido("entrar", { email: "pessoa@exemplo", senha: SENHA }, "203.0.113.13"),
  );
  expect(resposta.status).toBe(401);
});
