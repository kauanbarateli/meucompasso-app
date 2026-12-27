import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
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

// A atualização de quem usa: se uma falha, o banco fica como estava antes da primeira.
describe("tudo ou nada", () => {
  it("desfaz também a migração que tinha dado certo antes da que falhou", async () => {
    const pasta = mkdtempSync(join(tmpdir(), "migracoes-"));
    writeFileSync(
      join(pasta, "900000000001_entra.sql"),
      "CREATE TABLE public.entrou (id int PRIMARY KEY)",
    );
    writeFileSync(join(pasta, "900000000002_falha.sql"), "SELECT 1/0");

    await expect(
      migrar(conexao, { tudoOuNada: true, pasta: pathToFileURL(pasta + sep) }),
    ).rejects.toThrow(/division by zero/);

    const { rows } = await conexao.query(
      `SELECT to_regclass('public.entrou') AS tabela,
              (SELECT count(*)::int FROM migrations.applied WHERE name LIKE '9%') AS anotadas`,
    );
    expect(rows).toEqual([{ tabela: null, anotadas: 0 }]);
  });

  it("o que uma migração define só para si não vale na seguinte", async () => {
    const pasta = mkdtempSync(join(tmpdir(), "migracoes-"));
    writeFileSync(join(pasta, "900000000003_define.sql"), "SET LOCAL search_path TO pg_temp");
    writeFileSync(
      join(pasta, "900000000004_cria.sql"),
      "CREATE TABLE ficou_no_lugar (id int PRIMARY KEY)",
    );

    await migrar(conexao, { tudoOuNada: true, pasta: pathToFileURL(pasta + sep) });

    const { rows } = await conexao.query(
      "SELECT to_regclass('public.ficou_no_lugar')::text AS tabela",
    );
    expect(rows).toEqual([{ tabela: "ficou_no_lugar" }]);
  });
});

// A junção de dois andares deixa uma migração com data anterior à de outra já aplicada.
describe("migração com data anterior à de uma já aplicada", () => {
  const atrasadas = [
    "202612260400_aceite_dos_textos.sql",
    "202612272070_ordem_da_exclusao_e_email.sql",
  ];

  it("é aplicada num banco que já tem a das operações externas", async () => {
    const outra = `teste_${randomBytes(6).toString("hex")}`;
    const fundacao = await conectar(admin());
    await fundacao.query(`CREATE DATABASE ${outra} OWNER app_migrator`);
    const migrador = await conectar(admin(), "app_migrator", outra);
    try {
      // As duas dependentes chegam juntas: a de 2070 só substitui a função criada pela de 0400.
      await migrador.query(
        `CREATE SCHEMA migrations;
         CREATE TABLE migrations.applied (name text PRIMARY KEY, checksum text NOT NULL,
           applied_at timestamptz NOT NULL DEFAULT now())`,
      );
      for (const atrasada of atrasadas) {
        const texto = readFileSync(new URL(`../migracoes/${atrasada}`, import.meta.url), "utf8");
        await migrador.query("INSERT INTO migrations.applied (name, checksum) VALUES ($1, $2)", [
          atrasada,
          createHash("sha256").update(texto).digest("hex"),
        ]);
      }
      expect(await migrar(migrador)).toContain("202612260415_operacoes_externas.sql");
      await migrador.query("DELETE FROM migrations.applied WHERE name = ANY($1::text[])", [
        atrasadas,
      ]);

      expect(await migrar(migrador)).toEqual(atrasadas);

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
