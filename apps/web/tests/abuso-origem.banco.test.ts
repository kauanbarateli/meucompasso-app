import { contarCadastro } from "@app/servidor/limites-de-abuso";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it("conta a mesma origem apesar de mudar cabeçalhos não configurados", async () => {
  const respostas: Response[] = [];
  for (let indice = 0; indice < 11; indice++) {
    respostas.push(
      await cadastrar(
        new Request(`${ORIGEM}/api/conta`, {
          method: "POST",
          headers: {
            origin: ORIGEM,
            "content-type": "application/json",
            "x-rede-confiavel": "203.0.113.7",
            "x-forwarded-for": `198.51.100.${indice + 1}`,
          },
          body: JSON.stringify({
            nome: "Pessoa sintética",
            email: `${crypto.randomUUID()}@exemplo.invalid`,
            senha: `senha-sintetica-${crypto.randomUUID()}`,
            fuso: "UTC",
            aceite: { privacidade: 1, termos: 1 },
          }),
        }),
      ),
    );
  }
  expect(respostas.slice(0, 10).map((resposta) => resposta.status)).toEqual(Array(10).fill(200));
  expect(respostas[10]?.status).toBe(429);
  await expect(respostas[10]?.json()).resolves.toMatchObject({
    error: { code: "desafio_necessario" },
  });
  const contadores = await ambiente.comoAdmin<{
    scope: string;
    attempts: string;
    subject_hash: string;
  }>("SELECT scope, attempts, subject_hash FROM identity.registration_rate_limit ORDER BY scope");
  expect(contadores.map(({ scope, attempts }) => [scope, Number(attempts)])).toEqual([
    ["general", 11],
    ["network", 11],
  ]);
  expect(JSON.stringify(contadores)).not.toContain("203.0.113.7");
  expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain("203.0.113.7");
});

it("sem origem válida usa o limite geral sem revelar endereço em diagnóstico", async () => {
  await ambiente.comoAdmin("DELETE FROM identity.registration_rate_limit");
  vi.stubEnv("LIMITE_CADASTRO_GERAL_HORA", "2");
  try {
    const respostas = await Promise.all(
      Array.from({ length: 3 }, () =>
        cadastrar(
          new Request(`${ORIGEM}/api/conta`, {
            method: "POST",
            headers: {
              origin: ORIGEM,
              "content-type": "application/json",
              "x-rede-confiavel": "203.0.113.1, 198.51.100.2",
            },
            body: JSON.stringify({
              nome: "Pessoa sintética",
              email: `${crypto.randomUUID()}@exemplo.invalid`,
              senha: `senha-sintetica-${crypto.randomUUID()}`,
              fuso: "UTC",
              aceite: { privacidade: 1, termos: 1 },
            }),
          }),
        ),
      ),
    );
    expect(respostas.map((resposta) => resposta.status).sort()).toEqual([200, 200, 429]);
    const registros = await ambiente.comoAdmin<{ dados: string }>(
      "SELECT row_to_json(t)::text AS dados FROM identity.registration_rate_limit t",
    );
    expect(JSON.stringify(registros)).not.toContain("203.0.113.1");
    expect(JSON.stringify(registros)).not.toContain("198.51.100.2");
    const geral = await ambiente.comoAdmin<{ attempts: string }>(
      "SELECT attempts FROM identity.registration_rate_limit WHERE scope = 'general'",
    );
    expect(Number(geral[0]?.attempts)).toBe(3);
  } finally {
    vi.stubEnv("LIMITE_CADASTRO_GERAL_HORA", "1000");
  }
});

it("confere o dia da chave somente depois de obter a trava da janela", async () => {
  const [relogio] = await ambiente.comoAdmin<{ ontem: string }>(
    "SELECT ((clock_timestamp() AT TIME ZONE 'UTC')::date - 1)::text AS ontem",
  );
  if (!relogio) throw new Error("Relógio do banco indisponível.");
  const conexao = await ambiente.banco.conexoes.connect();
  let pendente: Promise<"permitido" | "desafio" | "dia_mudou"> | undefined;
  try {
    await conexao.query("BEGIN");
    await conexao.query(
      "SELECT pg_advisory_xact_lock(hashtext('identity.registration_rate_limit'))",
    );
    pendente = contarCadastro(ambiente.banco.conexoes, relogio.ontem, null, 10, 1000);
    const estado = await Promise.race([
      pendente.then(() => "terminou"),
      new Promise<string>((pronto) => setTimeout(() => pronto("aguardando"), 150)),
    ]);
    expect(estado).toBe("aguardando");
  } finally {
    await conexao.query("ROLLBACK");
    conexao.release();
  }
  if (!pendente) throw new Error("Contagem não iniciada.");
  await expect(pendente).resolves.toBe("dia_mudou");
});

it("o desafio permite uma criação e não aceita reutilização nem outra rede", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("LIMITE_CADASTRO_REDE_HORA", "1");
  const criar = (rede: string, desafio?: { token: string; resposta: string }) =>
    cadastrar(
      new Request(`${ORIGEM}/api/conta`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          "content-type": "application/json",
          "x-rede-confiavel": rede,
        },
        body: JSON.stringify({
          nome: "Pessoa sintética",
          email: `${crypto.randomUUID()}@exemplo.invalid`,
          senha: `senha-sintetica-${crypto.randomUUID()}`,
          fuso: "UTC",
          aceite: { privacidade: 1, termos: 1 },
          ...(desafio && { desafio }),
        }),
      }),
    );
  try {
    const rede = "203.0.113.91";
    expect((await criar(rede)).status).toBe(200);
    const solicitado = await criar(rede);
    expect(solicitado.status).toBe(429);
    const corpo = (await solicitado.json()) as {
      error: { desafio: { token: string; pergunta: string } };
    };
    expect(corpo.error.desafio.pergunta).toBeTruthy();
    const resposta = { token: corpo.error.desafio.token, resposta: "8" };
    expect((await criar("203.0.113.92")).status).toBe(200);
    expect((await criar("203.0.113.92", resposta)).status).toBe(429);
    expect((await criar(rede, resposta)).status).toBe(200);
    expect((await criar(rede, resposta)).status).toBe(429);
  } finally {
    vi.stubEnv("DESAFIO_SIMULADO", "nao");
    vi.stubEnv("LIMITE_CADASTRO_REDE_HORA", "10");
  }
});

it("mil cadastros sem resolver o desafio criam no máximo dez contas e e-mails", {
  timeout: 180_000,
}, async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("LIMITE_CADASTRO_REDE_HORA", "10");
  // A conta é por hora: na virada dela entram dez de cada lado. A nova tentativa parte de uma rede
  // que ainda não gastou nada.
  const rede = `2001:db8:${crypto.randomUUID().slice(0, 4)}:${crypto.randomUUID().slice(0, 4)}::1`;
  const enderecos = Array.from({ length: 1000 }, () => `${crypto.randomUUID()}@exemplo.invalid`);
  const respostas: number[] = [];
  for (const email of enderecos) {
    const resposta = await cadastrar(
      new Request(`${ORIGEM}/api/conta`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          "content-type": "application/json",
          "x-rede-confiavel": rede,
        },
        body: JSON.stringify({
          nome: "Pessoa sintética",
          email,
          senha: `senha-sintetica-${crypto.randomUUID()}`,
          fuso: "UTC",
          aceite: { privacidade: 1, termos: 1 },
        }),
      }),
    );
    respostas.push(resposta.status);
  }
  expect(respostas.filter((status) => status === 200)).toHaveLength(10);
  expect(respostas.filter((status) => status === 429)).toHaveLength(990);
  const contas = await ambiente.comoAdmin<{ total: number }>(
    'SELECT count(*)::int AS total FROM identity."user" WHERE email = ANY($1)',
    [enderecos],
  );
  expect(contas[0]?.total).toBe(10);
  await montagem().assentarEntregas();
  const mensagens = enderecos.flatMap((email) => montagem().caixaDeEmail?.retirar(email) ?? []);
  expect(mensagens.length).toBeLessThanOrEqual(10);
});
