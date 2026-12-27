/**
 * Sonda da terceira revisão do OP-11 (d04d793f, em junta/leva-85). Destino: infra/recuperacao/tests/
 * pnpm vitest run --project banco --reporter=verbose infra/recuperacao/tests/sonda-opus-op11-ctid-na-volta.banco.test.ts
 * Verde = o defeito não existe. Só dado sintético.
 *
 * A permissão da limpeza está numa coluna de sistema. Se o dump não a levar, a base restaurada
 * recusa a limpeza diária e nada mais sai por prazo.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { criarArmazem } from "../armazem.ts";
import { copiar } from "../copia.ts";
import { restaurar } from "../restauracao.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";
import { type Cenario, criarCenario } from "./apoio.ts";

let cenario: Cenario;
const agora = () => new Date();
beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});
afterAll(() => cenario?.fechar());

const permissoes = (base: string) =>
  cenario.sql<{ tabela: string; posicao: string | null }>(
    base,
    `SELECT c.relname AS tabela, a.attacl::text AS posicao
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'ctid'
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('draft_keys', 'operation_receipts', 'change_log')
      ORDER BY 1`,
  );

it("K a base restaurada mantém a permissão de que a limpeza em lotes precisa", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "sonda-op11-"));
  try {
    const origem = await cenario.origem();
    const armazem = criarArmazem({ pasta, chave: randomBytes(32) });
    await copiar({
      armazem,
      agora,
      origem: origem.servidor,
      armazenamento: criarArmazenamentoSimulado(),
      oficina: cenario.servidor(cenario.baseNova()),
    });
    const base = cenario.baseNova();
    await restaurar({
      armazem,
      armazenamento: criarArmazenamentoSimulado(),
      agora,
      destino: cenario.servidor(base),
    });
    const antes = await permissoes(origem.base);
    const depois = await permissoes(base);
    console.log("K origem:", antes, "| restaurada:", depois);
    expect(antes).toHaveLength(3);
    for (const { posicao } of [...antes, ...depois]) expect(posicao).toContain("app_worker=r");
    expect(depois).toHaveLength(3);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}, 120_000);
