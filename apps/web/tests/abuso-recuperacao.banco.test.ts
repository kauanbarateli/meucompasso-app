import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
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

it("o correio recebe os pedidos sem limite duplicado por endereço", async () => {
  const pessoa = await ambiente.pessoa();
  const [registro] = await ambiente.comoAdmin<{ email: string }>(
    'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
    [pessoa.titular],
  );
  if (!registro) throw new Error("Conta sintética não encontrada.");
  const { email } = registro;
  const pedir = (endereco: string) =>
    recuperar(
      new Request(`${ORIGEM}/api/recuperar-senha`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ email: endereco }),
      }),
    );
  const ausente = `${crypto.randomUUID()}@exemplo.invalid`;
  const respostas: Response[] = [];
  for (let indice = 0; indice < 5; indice++) {
    respostas.push(await pedir(email));
    await montagem().assentarEntregas();
    expect(montagem().caixaDeEmail?.retirar(email)).toHaveLength(1);
  }
  respostas.push(await pedir(ausente));
  await montagem().assentarEntregas();
  expect(montagem().caixaDeEmail?.retirar(ausente)).toHaveLength(0);
  expect(respostas.every((resposta) => resposta.status === 200)).toBe(true);
  expect(new Set(await Promise.all(respostas.map((resposta) => resposta.text()))).size).toBe(1);
  const contadores = await ambiente.comoAdmin(
    "SELECT subject_hash FROM identity.recovery_rate_limit",
  );
  expect(contadores).toHaveLength(0);
});

it("a mesma rede recebe desafio sem revelar se o endereço existe", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("LIMITE_RECUPERACAO_REDE_HORA", "1");
  const pessoa = await ambiente.pessoa();
  const [registro] = await ambiente.comoAdmin<{ email: string }>(
    'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
    [pessoa.titular],
  );
  if (!registro) throw new Error("Conta sintética não encontrada.");
  const pedir = (email: string, desafio?: { token: string; resposta: string }) =>
    recuperar(
      new Request(`${ORIGEM}/api/recuperar-senha`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          "content-type": "application/json",
          "x-rede-confiavel": "203.0.113.111",
        },
        body: JSON.stringify({ email, ...(desafio && { desafio }) }),
      }),
    );
  try {
    expect((await pedir(registro.email)).status).toBe(200);
    const real = await pedir(registro.email);
    const ausente = await pedir(`${crypto.randomUUID()}@exemplo.invalid`);
    expect([real.status, ausente.status]).toEqual([429, 429]);
    const corpo = (await real.json()) as {
      error: { code: string; message: string; desafio: { token: string; pergunta: string } };
    };
    const outro = (await ausente.json()) as typeof corpo;
    expect([corpo.error.code, corpo.error.message, corpo.error.desafio.pergunta]).toEqual([
      outro.error.code,
      outro.error.message,
      outro.error.desafio.pergunta,
    ]);
    const resposta = { token: corpo.error.desafio.token, resposta: "8" };
    expect((await pedir(registro.email, resposta)).status).toBe(200);
    expect((await pedir(registro.email, resposta)).status).toBe(429);
  } finally {
    vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
    vi.stubEnv("DESAFIO_SIMULADO", "nao");
    vi.stubEnv("LIMITE_RECUPERACAO_REDE_HORA", "10");
  }
});
