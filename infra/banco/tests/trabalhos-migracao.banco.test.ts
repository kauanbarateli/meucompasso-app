/** A migração da fila sobre um banco que já tinha mudanças e trabalhos. */
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { conectar, criarBase } from "../local.ts";

const PASTA = new URL("../migracoes/", import.meta.url);
const NOVA = "202612252110_trabalhos.sql";
const base = `teste_${randomBytes(6).toString("hex")}`;
const admin = () => ({ ...inject("banco"), banco: "postgres" });
let conexao: Awaited<ReturnType<typeof conectar>>;

beforeAll(async () => {
  // Cria os papéis que ainda faltarem no servidor, pelo caminho de sempre.
  await criarBase(admin(), base);
  const fundacao = await conectar(admin());
  await fundacao.query(`DROP DATABASE ${base} WITH (FORCE)`);
  await fundacao.query(`CREATE DATABASE ${base} OWNER app_migrator`);
  await fundacao.end();
  conexao = await conectar(admin(), "app_migrator", base);
});
afterAll(async () => {
  await conexao?.end();
  const fundacao = await conectar(admin());
  await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
  await fundacao.end();
});

const aplicar = (nomes: string[]) =>
  nomes.reduce(
    async (antes, nome) => {
      await antes;
      await conexao.query(readFileSync(new URL(nome, PASTA), "utf8"));
    },
    Promise.resolve() as Promise<void>,
  );

it("os identificadores que o diário já provava continuam recusados", async () => {
  const todas = readdirSync(PASTA).sort();
  await aplicar(todas.filter((nome) => nome < NOVA));
  await conexao.query(`
    INSERT INTO accounts (owner_id, timezone, created_at)
      VALUES ('0198a000-0000-7000-8000-00000000000a', 'UTC', now());
    INSERT INTO change_log (owner_id, change_number, entity_type, entity_id, entity_version,
                            operation_id, changed_at)
      SELECT owner_id, n, 'tarefa', '0198a000-0000-7000-8000-000000000001', n,
             gen_random_uuid(), now()
      FROM accounts, generate_series(1, 2) AS n;
    INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
      SELECT owner_id, gen_random_uuid(), 'x', 'tarefa', gen_random_uuid(), now() FROM accounts;
  `);

  await aplicar([NOVA]);

  const usados = await conexao.query("SELECT entity_type, entity_id FROM used_identifiers");
  expect(usados.rows).toEqual([
    { entity_type: "tarefa", entity_id: "0198a000-0000-7000-8000-000000000001" },
  ]);
  const fila = await conexao.query("SELECT status, attempts, run_at FROM jobs");
  expect(fila.rows).toEqual([{ status: "pending", attempts: 0, run_at: null }]);
});
