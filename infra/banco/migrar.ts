/** Aplica, em ordem de data e hora, as migrações que o banco ainda não tem. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Client } from "pg";

const PASTA = new URL("./migracoes/", import.meta.url);

/**
 * Papel é do servidor inteiro, e a trava das migrações é só de uma base: duas bases migradas ao
 * mesmo tempo disputam a mesma linha do catálogo, e o Postgres recusa a segunda.
 */
const disputouPapel = (erro: unknown) => {
  const { message, constraint } = (erro ?? {}) as { message?: string; constraint?: string };
  return message === "tuple concurrently updated" || constraint?.startsWith("pg_") === true;
};

export async function migrar(
  conexao: Client,
  /** `tudoOuNada`: a falha de uma desfaz também as que vieram antes dela nesta chamada. */
  { tudoOuNada = false, pasta = PASTA } = {},
): Promise<string[]> {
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

    // A que disputou foi desfeita inteira, então é só repetir o que ainda não entrou.
    let emCurso = "";
    const repetir = async (erro: unknown, vez: number) => {
      if (vez >= 5 || !disputouPapel(erro)) throw erro;
      console.log(`Repetindo a migração ${emCurso}: disputou um papel (tentativa ${vez + 1}).`);
      await new Promise((pronto) => setTimeout(pronto, vez * 100));
    };
    const aplicar = async () => {
      if (tudoOuNada) await conexao.query("BEGIN");
      for (const nome of readdirSync(pasta)
        .filter((arquivo) => arquivo.endsWith(".sql"))
        .sort()) {
        const texto = readFileSync(new URL(nome, pasta), "utf8");
        const resumo = createHash("sha256").update(texto).digest("hex");
        const anterior = aplicadas.get(nome);
        if (anterior) {
          if (anterior !== resumo) {
            throw new Error(`Migração já aplicada foi alterada: ${nome}. Crie uma nova.`);
          }
          continue;
        }
        emCurso = nome;
        for (let vez = 1; ; vez += 1) {
          try {
            if (!tudoOuNada) await conexao.query("BEGIN");
            await conexao.query(texto);
            await conexao.query("INSERT INTO migrations.applied (name, checksum) VALUES ($1, $2)", [
              nome,
              resumo,
            ]);
            if (!tudoOuNada) await conexao.query("COMMIT");
            // Na transação única, o `SET LOCAL` de uma ainda valeria na seguinte.
            else await conexao.query("RESET ROLE; RESET ALL");
            break;
          } catch (erro) {
            await conexao.query("ROLLBACK");
            // Na transação única, a repetição é de tudo, lá fora.
            if (tudoOuNada) throw erro;
            await repetir(erro, vez);
          }
        }
        novas.push(nome);
      }
      // A junção pode acrescentar tabelas depois da migração que criou a captura.
      await conexao.query(`DO $$ BEGIN
      IF to_regprocedure('recovery.install()') IS NOT NULL THEN PERFORM recovery.install(); END IF;
    END $$`);
      // A tabela com titular que chegou depois da exclusão: sem a permissão e a política do papel,
      // a exclusão pararia nela.
      await conexao.query(`DO $$ BEGIN
      IF to_regprocedure('public.cobrir_exclusao()') IS NOT NULL THEN
        PERFORM public.cobrir_exclusao();
      END IF;
    END $$`);
      // Aplicada depois da exclusão, a migração que cria a função a devolveria ao papel da pessoa,
      // que apagaria a própria conta sem senha e sem espera.
      await conexao.query(`DO $$ BEGIN
      IF to_regprocedure('public.delete_current_account()') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.delete_current_account() FROM app_person;
        GRANT EXECUTE ON FUNCTION public.delete_current_account() TO app_eraser;
      END IF;
    END $$`);
      if (tudoOuNada) await conexao.query("COMMIT");
    };
    for (let vez = 1; ; vez += 1) {
      try {
        await aplicar();
        return novas;
      } catch (erro) {
        if (!tudoOuNada) throw erro;
        // Sem transação aberta, o Postgres só avisa.
        await conexao.query("ROLLBACK");
        novas.length = 0;
        await repetir(erro, vez);
      }
    }
  } finally {
    await conexao.query("SELECT pg_advisory_unlock(hashtext('migracoes'))");
  }
}
