import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { conectar, criarBase } from "../local.ts";
import { migrar } from "../migrar.ts";

const base = `teste_${randomBytes(6).toString("hex")}`;
const admin = () => ({ ...inject("banco"), banco: "postgres" });
let conexao: Awaited<ReturnType<typeof conectar>>;

beforeAll(async () => {
  await criarBase(admin(), base);
  conexao = await conectar(admin(), "app_migrator", base);
});
afterAll(async () => {
  await conexao?.end();
  const fundacao = await conectar(admin());
  await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
  await fundacao.end();
});

describe("migrações", () => {
  it("não reaplica o que já está no banco", async () => {
    expect(await migrar(conexao)).toEqual([]);
  });

  it("recusa continuar quando uma migração aplicada foi alterada", async () => {
    await conexao.query("UPDATE migrations.applied SET checksum = 'outro'");

    await expect(migrar(conexao)).rejects.toThrow(/Migração já aplicada foi alterada/);
  });
});

// A junção de dois andares deixa uma migração com data anterior à de outra já aplicada.
describe("migração com data anterior à de uma já aplicada", () => {
  const atrasada = "202612260400_aceite_dos_textos.sql";

  it("é aplicada num banco que já tem a das operações externas", async () => {
    const outra = `teste_${randomBytes(6).toString("hex")}`;
    const fundacao = await conectar(admin());
    await fundacao.query(`CREATE DATABASE ${outra} OWNER app_migrator`);
    const migrador = await conectar(admin(), "app_migrator", outra);
    try {
      // O banco de antes da junção: tudo aplicado, menos a atrasada, que é dada por feita.
      const texto = readFileSync(new URL(`../migracoes/${atrasada}`, import.meta.url), "utf8");
      await migrador.query(
        `CREATE SCHEMA migrations;
         CREATE TABLE migrations.applied (name text PRIMARY KEY, checksum text NOT NULL,
           applied_at timestamptz NOT NULL DEFAULT now())`,
      );
      await migrador.query("INSERT INTO migrations.applied (name, checksum) VALUES ($1, $2)", [
        atrasada,
        createHash("sha256").update(texto).digest("hex"),
      ]);
      expect(await migrar(migrador)).toContain("202612260415_operacoes_externas.sql");
      await migrador.query("DELETE FROM migrations.applied WHERE name = $1", [atrasada]);

      expect(await migrar(migrador)).toEqual([atrasada]);

      const { rows } = await migrador.query(
        `SELECT has_table_privilege('app_person', 'accounts', 'DELETE') AS apaga_conta,
                has_table_privilege('app_person', 'external_operations', 'DELETE') AS apaga_operacao,
                has_function_privilege('app_person', 'public.delete_current_account()', 'EXECUTE')
                  AS pessoa_exclui,
                has_function_privilege('app_eraser', 'public.delete_current_account()', 'EXECUTE')
                  AS exclusao_exclui,
                to_regclass('public.policy_acceptances') IS NOT NULL AS aceites`,
      );
      expect(rows).toEqual([
        {
          apaga_conta: false,
          apaga_operacao: true,
          pessoa_exclui: false,
          exclusao_exclui: true,
          aceites: true,
        },
      ]);
    } finally {
      await migrador.end();
      await fundacao.query(`DROP DATABASE IF EXISTS ${outra} WITH (FORCE)`);
      await fundacao.end();
    }
  });
});

it("o grupo da cópia lê apenas as tabelas de diagnóstico sem poder alterá-las", async () => {
  const { rows } = await conexao.query(`
    SELECT c.relname AS tabela,
      has_schema_privilege('app_backup_diagnostico', n.oid, 'USAGE') AS uso,
      has_table_privilege('app_backup_diagnostico', c.oid, 'SELECT') AS leitura,
      has_table_privilege('app_backup_diagnostico', c.oid, 'INSERT') AS grava,
      has_table_privilege('app_person', c.oid, 'SELECT') AS pessoa_le
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'operation_diagnostics' AND c.relkind = 'r'
    ORDER BY c.relname
  `);
  expect(rows).toEqual(
    ["account_usage", "alerts", "episodes", "events", "usage_totals"].map((tabela) => ({
      tabela,
      uso: true,
      leitura: true,
      grava: false,
      pessoa_le: false,
    })),
  );
});

it("captura a tabela de repetições criada depois da primeira instalação", async () => {
  const { rows } = await conexao.query<{ captured: boolean }>(
    "SELECT captured FROM recovery.tables WHERE schema_name = 'public' AND table_name = 'bill_series'",
  );
  expect(rows).toEqual([{ captured: true }]);
});

it("operação lê apenas os totais de consumo, sem acesso à ligação com a conta", async () => {
  const { rows } = await conexao.query(`SELECT
    has_schema_privilege('app_operator', 'operation_diagnostics', 'USAGE') AS esquema,
    has_table_privilege('app_operator', 'operation_diagnostics.account_usage', 'SELECT') AS totais,
    has_table_privilege('app_operator', 'operation_diagnostics.account_usage', 'INSERT') AS grava,
    has_column_privilege('app_operator', 'accounts', 'diagnostic_ref', 'SELECT') AS vinculo`);
  expect(rows).toEqual([{ esquema: true, totais: true, grava: false, vinculo: false }]);
});
