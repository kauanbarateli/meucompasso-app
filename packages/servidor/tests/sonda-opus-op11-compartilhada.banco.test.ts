/**
 * Sonda da segunda revisão do OP-11 (3cf82aa0 e 6a3664e2). Destino: packages/servidor/tests/
 * pnpm vitest run --project banco --reporter=verbose packages/servidor/tests/sonda-opus-op11-compartilhada.banco.test.ts
 * Verde = o defeito não existe. Só dado sintético.
 *
 * O serviço publicado usa a conexão compartilhada do Neon (docs/operacao/publicar.md), que troca de
 * conexão do servidor entre uma transação e outra (39 vezes em 20 rodadas, docs/provas/PR-03).
 * Aqui a troca é imitada com três conexões em rodízio: fora de transação, cada comando cai na
 * seguinte; dentro, todos ficam na mesma.
 */
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { criarBanco } from "../banco.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/** Um pedido por vez: com `max: 1`, duas transações nunca disputam a mesma conexão do servidor. */
async function compartilhada() {
  const configuracao = ambiente.configuracao("app_service");
  const servidores = [1, 2, 3].map(() => new pg.Client(configuracao));
  for (const servidor of servidores) {
    servidor.on("error", () => {});
    await servidor.connect();
  }
  const banco = criarBanco({ ...configuracao, max: 1 });
  let vez = 0;
  banco.conexoes.on("connect", (conexao) => {
    let presa: pg.Client | undefined;
    conexao.query = ((comando: string, valores?: unknown[]) => {
      const servidor = presa ?? (servidores[vez++ % servidores.length] as pg.Client);
      if (/^\s*(?:begin|start\s+transaction)\b/i.test(comando)) presa = servidor;
      else if (/^\s*(?:commit|rollback)\s*;?\s*$/i.test(comando)) presa = undefined;
      return servidor.query(comando, valores);
    }) as unknown as typeof conexao.query;
  });
  return {
    banco,
    async sobras() {
      const prazos: string[] = [];
      for (const servidor of servidores) {
        const { rows } = await servidor.query<{ prazo: string }>(
          "SELECT current_setting('transaction_timeout') AS prazo",
        );
        prazos.push(rows[0]?.prazo ?? "");
      }
      return prazos;
    },
    async fechar() {
      await banco.fechar();
      for (const servidor of servidores) await servidor.end().catch(() => {});
    },
  };
}

it("G1 na conexão compartilhada, o retrato de 24 s da exportação não é cortado", async () => {
  const alvo = await compartilhada();
  try {
    const lido = await alvo.banco
      .comoPessoa(
        a.titular,
        async (transacao) => {
          for (let i = 0; i < 3; i++) await sql`SELECT pg_sleep(8)`.execute(transacao);
          return "inteiro";
        },
        { retrato: true },
      )
      .catch((erro: { code?: string }) => `cortado: ${erro.code ?? erro}`);
    console.log("G1", lido);
    expect(lido).toBe("inteiro");
  } finally {
    await alvo.fechar();
  }
}, 60_000);

it("G2 na conexão compartilhada, o prazo da fila não sobra para o pedido de outra pessoa", async () => {
  const alvo = await compartilhada();
  try {
    const antes = await alvo.sobras();
    await alvo.banco.comoPessoa(
      a.titular,
      async (transacao) => {
        await sql`SELECT 1`.execute(transacao);
      },
      { prazoFila: true },
    );
    const depois = await alvo.sobras();
    console.log("G2 antes:", antes, "| depois:", depois);
    expect(depois).toEqual(antes);
  } finally {
    await alvo.fechar();
  }
}, 30_000);

it("G3 na conexão compartilhada, a gravação da fila ainda para aos 3 s", async () => {
  const alvo = await compartilhada();
  try {
    const inicio = performance.now();
    const fim = await alvo.banco
      .comoPessoa(
        a.titular,
        async (transacao) => {
          await sql`SELECT pg_sleep(7)`.execute(transacao);
          return "passou";
        },
        { prazoFila: true },
      )
      .catch((erro: { code?: string }) => `cortado: ${erro.code ?? erro}`);
    const demora = Math.round(performance.now() - inicio);
    console.log("G3", fim, "| demora (ms):", demora);
    expect(fim).not.toBe("passou");
    expect(demora).toBeLessThan(4_500);
  } finally {
    await alvo.fechar();
  }
}, 30_000);
