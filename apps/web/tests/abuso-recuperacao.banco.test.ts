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

it("limita recuperação concorrente sem revelar a existência do endereço", async () => {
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
  const respostas = await Promise.all([
    ...Array.from({ length: 6 }, () => pedir(email)),
    ...Array.from({ length: 6 }, () => pedir(ausente)),
  ]);
  expect(new Set(await Promise.all(respostas.map((resposta) => resposta.text()))).size).toBe(1);
  expect(respostas.every((resposta) => resposta.status === 200)).toBe(true);
  await new Promise<void>((pronto) => setImmediate(pronto));
  expect(montagem().caixaDeEmail?.retirar(email)).toHaveLength(3);
  expect(montagem().caixaDeEmail?.retirar(ausente)).toHaveLength(0);
  const contadores = await ambiente.comoAdmin<{ subject_hash: string; attempts: string }>(
    "SELECT subject_hash, attempts FROM identity.recovery_rate_limit ORDER BY subject_hash",
  );
  expect(contadores.map((contador) => Number(contador.attempts))).toEqual([6, 6]);
  expect(JSON.stringify(contadores)).not.toContain(email);
  expect(JSON.stringify(contadores)).not.toContain(ausente);
  await ambiente.comoAdmin(
    "UPDATE identity.recovery_rate_limit SET accepted_at = ARRAY[clock_timestamp() - interval '2 hours'], expires_at = clock_timestamp() - interval '1 hour'",
  );
  expect((await pedir(email)).status).toBe(200);
  await new Promise<void>((pronto) => setImmediate(pronto));
  expect(montagem().caixaDeEmail?.retirar(email)).toHaveLength(1);
});
