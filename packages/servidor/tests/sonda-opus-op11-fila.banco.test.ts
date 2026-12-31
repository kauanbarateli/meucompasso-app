/**
 * Sonda da revisão do OP-11 (4f9fdefc). Destino: packages/servidor/tests/
 * pnpm vitest run --project banco --reporter=verbose packages/servidor/tests/sonda-opus-op11-fila.banco.test.ts
 * Verde = o defeito não existe. Só dado sintético.
 */
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { limitarDuracao } from "../lib/fila.ts";
import { abrirFila, executorDe, semear, situacao } from "./fila-apoio.ts";
import { efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirFila([moduloDaFila("um", efeitoDeReferencia)]);
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

it("C o trabalho que venceu durante uma pausa de 45 minutos roda quando a cópia volta", async () => {
  const { id } = await semear(ambiente, a, "um");
  await ambiente.comoAdmin(
    "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
  );
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'sonda', NULL, clock_timestamp() - interval '54 minutes')`);
  try {
    for (let visita = 1; visita <= 9; visita++) {
      await executorDe(ambiente).executar();
      const linha = await situacao(ambiente, id);
      expect(linha).toMatchObject({ status: "pending", attempts: 0 });
      console.log(`C visita ${visita}:`, linha?.status, linha?.attempts, linha?.error_type);
      ambiente.relogio.avancar(5 * 60_000 + 1);
    }
  } finally {
    await ambiente.comoAdmin("DELETE FROM recovery.changes WHERE schema_name = 'sintetico'");
    await ambiente.comoAdmin("UPDATE recovery.copy_control SET configured = false");
  }
  await executorDe(ambiente).executar();
  expect(await situacao(ambiente, id)).toMatchObject({ status: "done" });
}, 60_000);

it("D o limite de 3 s do trabalho continua valendo com 20 s no papel", async () => {
  const inicio = performance.now();
  const erro = await ambiente.banco
    .comoPessoa(
      a.titular,
      async (transacao) => {
        await limitarDuracao(transacao);
        await sql`SELECT pg_sleep(7)`.execute(transacao);
      },
      { prazoFila: true },
    )
    .then(
      () => null,
      (falha: unknown) => falha,
    );
  const demora = Math.round(performance.now() - inicio);
  console.log(
    "D demora (ms):",
    demora,
    "| erro:",
    (erro as { code?: string } | null)?.code ?? erro,
  );
  expect(erro).not.toBeNull();
  expect(demora).toBeLessThan(4_500);
}, 30_000);

it("E o retrato da exportação, que só lê, passa de 20 s sem ser cortado", async () => {
  const lido = await ambiente.banco
    .comoPessoa(
      a.titular,
      async (transacao) => {
        for (let i = 0; i < 3; i++) await sql`SELECT pg_sleep(8)`.execute(transacao);
        return "inteiro";
      },
      { retrato: true },
    )
    .catch((erro: { code?: string }) => `cortado: ${erro.code}`);
  console.log("E", lido);
  expect(lido).toBe("inteiro");
}, 60_000);
