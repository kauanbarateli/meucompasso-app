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
