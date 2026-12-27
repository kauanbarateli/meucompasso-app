/**
 * Sonda da terceira revisão do OP-11 (d04d793f, em junta/leva-85). Destino: packages/servidor/tests/
 * pnpm vitest run --project banco --reporter=verbose packages/servidor/tests/sonda-opus-op11-lote.banco.test.ts
 * Verde = o defeito não existe. Só dado sintético.
 *
 * O lote escolhe a linha pelo endereço físico. Aqui a linha é regravada depois da escolha e antes
 * do DELETE, que fica esperando a trava dela: a versão nova, dentro do prazo, tem de ficar.
 */
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { apagarVencidos, reabrirFalha } from "../lib/limpeza.ts";
import type { Transacao } from "../modulo.ts";
import { abrirFila, semear, situacao } from "./fila-apoio.ts";
import { efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirFila([moduloDaFila("um", efeitoDeReferencia)]);
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/** Falso: a limpeza não chegou a esperar, e a prova não vale. */
async function alguemEspera() {
  for (let vez = 0; vez < 60; vez++) {
    const [linha] = await ambiente.comoAdmin<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (linha?.n) return true;
    await new Promise((seguir) => setTimeout(seguir, 50));
  }
  return false;
}

async function regravarDuranteALimpeza(
  abrir: (trabalho: (transacao: Transacao) => Promise<void>) => Promise<void>,
  regravar: (transacao: Transacao) => Promise<unknown>,
) {
  let soltar = () => {};
  const porta = new Promise<void>((seguir) => {
    soltar = seguir;
  });
  let avisar = () => {};
  const regravada = new Promise<void>((seguir) => {
    avisar = seguir;
  });
  const outra = abrir(async (transacao) => {
    await regravar(transacao);
    avisar();
    await porta;
  });
  try {
    await Promise.race([regravada, outra]);
    const limpeza = ambiente.banco.comoExecutor((transacao) =>
      apagarVencidos(transacao, instante(new Date().toISOString())),
    );
    const esperou = await alguemEspera();
    soltar();
    await outra;
    await limpeza;
    return esperou;
  } finally {
    soltar();
  }
}

it("J1 a chave de rascunho renovada durante o lote não é apagada", async () => {
  await ambiente.comoAdmin(
    `INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
     VALUES ($1, repeat('a', 43), decode(repeat('01', 32), 'hex'), true, now() - interval '5 days')`,
    [a.titular],
  );
  const esperou = await regravarDuranteALimpeza(
    (trabalho) => ambiente.banco.comoPessoa(a.titular, trabalho),
    (transacao) =>
      sql`UPDATE draft_keys SET expires_at = now() + interval '30 days'
          WHERE owner_id = ${a.titular}`.execute(transacao),
  );
  const restam = await ambiente.comoAdmin(
    "SELECT expires_at > now() AS vale FROM draft_keys WHERE owner_id = $1",
    [a.titular],
  );
  console.log("J1 a limpeza esperou:", esperou, "| restam:", restam);
  expect(esperou).toBe(true);
  expect(restam).toEqual([{ vale: true }]);
}, 30_000);

it("J2 o trabalho reaberto durante o lote não é apagado", async () => {
  const { id } = await semear(ambiente, a, "um");
  const [linha] = await ambiente.comoAdmin<{ seq: string }>(
    `UPDATE jobs SET status = 'failed', finished_at = now() - interval '100 days'
      WHERE id = $1 RETURNING seq::text AS seq`,
    [id],
  );
  if (!linha) throw new Error("Trabalho sintético ausente.");
  const esperou = await regravarDuranteALimpeza(
    (trabalho) => ambiente.banco.comoExecutor(trabalho),
    (transacao) => reabrirFalha(transacao, linha.seq),
  );
  const restou = await situacao(ambiente, id);
  console.log("J2 a limpeza esperou:", esperou, "| situação:", restou?.status);
  expect(esperou).toBe(true);
  expect(restou).toMatchObject({ status: "pending" });
}, 30_000);
