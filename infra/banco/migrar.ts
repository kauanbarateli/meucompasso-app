/** Aplica, em ordem de data e hora, as migrações que o banco ainda não tem. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Client } from "pg";

const PASTA = new URL("./migracoes/", import.meta.url);

export async function migrar(conexao: Client): Promise<string[]> {
  // Duas cópias do serviço subindo juntas não aplicam a mesma migração duas vezes.
  await conexao.query("SELECT pg_advisory_lock(hashtext('migracoes'))");
  try {
    await conexao.query(`
      CREATE SCHEMA IF NOT EXISTS migrations;
      CREATE TABLE IF NOT EXISTS migrations.applied (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const { rows } = await conexao.query("SELECT name, checksum FROM migrations.applied");
    const aplicadas = new Map(rows.map(({ name, checksum }) => [name, checksum]));
    const novas: string[] = [];

    for (const nome of readdirSync(PASTA)
      .filter((arquivo) => arquivo.endsWith(".sql"))
      .sort()) {
      const texto = readFileSync(new URL(nome, PASTA), "utf8");
      const resumo = createHash("sha256").update(texto).digest("hex");
      const anterior = aplicadas.get(nome);
      if (anterior) {
        if (anterior !== resumo) {
          throw new Error(`Migração já aplicada foi alterada: ${nome}. Crie uma nova.`);
        }
        continue;
      }
      try {
        await conexao.query("BEGIN");
        await conexao.query(texto);
        await conexao.query("INSERT INTO migrations.applied (name, checksum) VALUES ($1, $2)", [
          nome,
          resumo,
        ]);
        await conexao.query("COMMIT");
      } catch (erro) {
        await conexao.query("ROLLBACK");
        throw erro;
      }
      novas.push(nome);
    }
    // A junção pode acrescentar tabelas depois da migração que criou a captura.
    await conexao.query(`DO $$ BEGIN
      IF to_regprocedure('recovery.install()') IS NOT NULL THEN PERFORM recovery.install(); END IF;
    END $$`);
    // Aplicada depois da exclusão, a migração que cria a função a devolveria ao papel da pessoa,
    // que apagaria a própria conta sem senha e sem espera.
    await conexao.query(`DO $$ BEGIN
      IF to_regprocedure('public.delete_current_account()') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.delete_current_account() FROM app_person;
        GRANT EXECUTE ON FUNCTION public.delete_current_account() TO app_eraser;
      END IF;
    END $$`);
    return novas;
  } finally {
    await conexao.query("SELECT pg_advisory_unlock(hashtext('migracoes'))");
  }
}
