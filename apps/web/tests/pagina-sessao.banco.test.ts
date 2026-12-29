/**
 * O que a sessão custa em cada página. Visitante não acorda o banco, e quem entrou tem a sessão
 * lida uma vez na pintura.
 */
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
let endereco: string;
/**
 * Sessão e pessoa; na transação (começo, papel com a suspensão, conta e fim), tarefas, sessões de
 * Estudos e perfil acrescentam uma leitura cada.
 */
const IDAS_DA_PINTURA = 9;
/** Sessão e pessoa. */
const IDAS_DO_PROXY = 2;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  endereco = `postgresql://${user}@${host}:${port}/${database}`;
  pessoa = await ambiente.pessoa();
  // O serviço montado pelo aplicativo só atende quem aceitou os textos (LG-03).
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

beforeEach(() => {
  // O serviço é montado uma vez por processo: cada caso monta o seu.
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("BANCO_SERVICO_URL", endereco);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
});

const pintar = async (cookie: string | null) =>
  (await import("../servidor/pagina.ts")).consultarNaPagina("tarefasDeHoje", cookie);
const passarPeloProxy = async (cookie: string) =>
  (await import("../proxy.ts")).proxy(new Request(`${ORIGEM}/`, { headers: { cookie } }));

/** Porta sem ninguém ouvindo. */
const bancoForaDoAr = () =>
  vi.stubEnv("BANCO_SERVICO_URL", "postgresql://app_service@127.0.0.1:1/nenhum");
const semVariavelDoBanco = () => vi.stubEnv("BANCO_SERVICO_URL", "");

/** Cada ida ao banco do serviço montado, a partir de agora. */
async function contarConsultas(): Promise<string[]> {
  const { montagem } = await import("../servidor/montagem.ts");
  const consultas: string[] = [];
  montagem().banco.conexoes.on("connect", (conexao) => {
    const original = conexao.query.bind(conexao) as (...a: unknown[]) => unknown;
    conexao.query = ((...argumentos: unknown[]) => {
      const [primeiro] = argumentos;
      consultas.push(typeof primeiro === "string" ? primeiro : (primeiro as { text: string }).text);
      return original(...argumentos);
    }) as typeof conexao.query;
  });
  return consultas;
}
const daSessao = (consultas: string[]) =>
  consultas.filter((texto) => /^select\b[\s\S]*"identity"\."session"/i.test(texto));

const VISITANTES = [
  ["sem cookie", null],
  ["com cookie de preferência", "preferencia=claro"],
  ["com um cookie de nome parecido", "outro.session_token_antigo=1"],
] as const;

describe.each(VISITANTES)("visitante %s", (_caso, cookie) => {
  it.each([
    ["o banco fora do ar", bancoForaDoAr],
    ["sem a variável do banco", semVariavelDoBanco],
  ])("continua visitante com %s", async (_quando, preparar) => {
    preparar();

    expect(await pintar(cookie)).toEqual({ situacao: "sem_sessao" });
  });

  it("passa pelo proxy sem uma ida ao banco", async () => {
    const consultas = await contarConsultas();

    const resposta = await passarPeloProxy(cookie ?? "");

    expect(resposta.headers.getSetCookie()).toEqual([]);
    expect(consultas).toEqual([]);
  });
});

it.each([
  ["http", "better-auth.session_token=qualquer.assinatura"],
  ["https", "preferencia=claro; __Secure-better-auth.session_token=qualquer.assinatura"],
])("com o cookie da sessão (%s) e o serviço fora, é indisponível", async (_esquema, cookie) => {
  semVariavelDoBanco();

  expect(await pintar(cookie)).toEqual({ situacao: "indisponivel" });
});

it("com sessão de verdade e o banco fora, não manda entrar de novo", async () => {
  bancoForaDoAr();

  expect(await pintar(pessoa.cookie)).toEqual({ situacao: "indisponivel" });
});

it("a abertura da transação recusa a conta suspensa, e só a escrita segura a linha dela", async () => {
  const outra = await ambiente.pessoa();
  const travarPorFora = () =>
    ambiente.comoAdmin("SELECT 1 FROM accounts WHERE owner_id = $1 FOR UPDATE NOWAIT", [
      outra.titular,
    ]);
  const { banco } = ambiente;
  await banco.comoPessoa(outra.titular, async () => {
    await expect(travarPorFora()).rejects.toThrow(/could not obtain lock/);
  });
  await banco.lerComoPessoa(outra.titular, async () => {
    await expect(travarPorFora()).resolves.toHaveLength(1);
  });

  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at = now(), deletion_due_at = now() + interval '7 days' WHERE owner_id = $1",
    [outra.titular],
  );
  const nada = async () => {};
  for (const tentativa of [
    () => banco.comoPessoa(outra.titular, nada),
    () => banco.comoPessoa(outra.titular, nada, { escreveNaConta: true }),
    () => banco.lerComoPessoa(outra.titular, nada),
  ]) {
    await expect(tentativa()).rejects.toMatchObject({ codigo: "conta_suspensa" });
  }
});

it("a pintura lê a sessão uma vez, e a conta continua conferida", async () => {
  const consultas = await contarConsultas();
  // O primeiro pedido do processo paga o que se confere uma vez só.
  await pintar(pessoa.cookie);
  consultas.length = 0;

  expect(await pintar(pessoa.cookie)).toMatchObject({
    situacao: "pronta",
    conta: pessoa.titular,
  });

  expect(daSessao(consultas)).toHaveLength(1);
  expect(consultas).toHaveLength(IDAS_DA_PINTURA);
});

it("o proxy gasta as idas de uma leitura de sessão", async () => {
  const consultas = await contarConsultas();
  await passarPeloProxy(pessoa.cookie);
  consultas.length = 0;

  await passarPeloProxy(pessoa.cookie);

  expect(daSessao(consultas)).toHaveLength(1);
  expect(consultas).toHaveLength(IDAS_DO_PROXY);
});

it("sessão sem conta não vira Painel: vai ao aceite, onde a conta nasce", async () => {
  const acesso = { email: "sem-conta@exemplo.invalid", senha: "senha-sintetica-local" };
  await ambiente.identidade.criarAcesso({ ...acesso, nome: "Sem Conta" });

  expect(await pintar(await ambiente.identidade.entrar(acesso))).toEqual({
    situacao: "aceite_pendente",
  });
});
