/**
 * Apagar e renomear o banco de uma instalação, só sob uma trava do próprio Postgres e só por quem
 * tem a instalação agora. Um corte pode deixar viva uma restauração antiga, e ela não pode tocar
 * no banco que a execução seguinte pôs em uso.
 *
 * Cada execução se anota no Postgres antes de mexer no banco. O DROP e o RENAME vão na conexão que
 * segura a trava: quem assume encerra a de quem ficou parado com ela, e o comando seguinte dele
 * não tem por onde sair.
 */
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { conectar } from "./local.ts";

type Conexao = Awaited<ReturnType<typeof conectar>>;

/** Dois números só desta trava. */
const TRAVA = [1953, 1];
const ANOTACAO = "execucao_da_instalacao";

async function comATrava<T>(
  admin: BancoLocal,
  antes: (conexao: Conexao) => Promise<unknown>,
  fazer: (conexao: Conexao) => Promise<T>,
): Promise<T> {
  const conexao = await conectar({ ...admin, banco: "postgres" });
  // A conexão encerrada por quem assumiu falha no comando seguinte, e não derruba o processo.
  conexao.on("error", () => {});
  try {
    await antes(conexao);
    await conexao.query("SET lock_timeout = '30s'");
    await conexao.query("SELECT pg_advisory_lock($1, $2)", TRAVA);
    return await fazer(conexao);
  } finally {
    await conexao.end().catch(() => {});
  }
}

/** Quem está anotado, ou `null` num banco que ninguém assumiu. */
async function anotada(conexao: Conexao): Promise<string | null> {
  const { rows } = await conexao.query("SELECT to_regclass($1) AS tabela", [ANOTACAO]);
  if (!rows[0].tabela) return null;
  return (await conexao.query(`SELECT execucao FROM ${ANOTACAO}`)).rows[0]?.execucao ?? null;
}

/**
 * Anota a execução como a da vez, encerrando quem ficou com a trava. Só vale para quem ainda é a
 * da vez: uma que ficou para trás não anota nem encerra ninguém.
 */
export async function assumir(admin: BancoLocal, execucao: string, daVez: () => string) {
  if (!execucao || execucao !== daVez()) return;
  await comATrava(
    admin,
    (conexao) =>
      conexao.query(
        `SELECT pg_terminate_backend(pid) FROM pg_locks
          WHERE locktype = 'advisory' AND granted AND classid = $1 AND objid = $2
            AND pid <> pg_backend_pid()`,
        TRAVA,
      ),
    async (conexao) => {
      if (execucao !== daVez()) return;
      await conexao.query(
        `CREATE TABLE IF NOT EXISTS ${ANOTACAO}
          (unica boolean PRIMARY KEY DEFAULT true CHECK (unica), execucao text NOT NULL)`,
      );
      await conexao.query(
        `INSERT INTO ${ANOTACAO} (execucao) VALUES ($1)
          ON CONFLICT (unica) DO UPDATE SET execucao = excluded.execucao`,
        [execucao],
      );
    },
  );
}

/**
 * Roda `fazer` com a trava, depois de conferir que a execução ainda é a anotada. O que apaga ou
 * renomeia vai pela conexão que `fazer` recebe.
 */
export async function naVez<T>(
  admin: BancoLocal,
  execucao: string,
  fazer: (conexao: Conexao) => Promise<T>,
): Promise<T> {
  return comATrava(
    admin,
    async () => {},
    async (conexao) => {
      if (!execucao || (await anotada(conexao)) !== execucao) {
        throw new Error("Outra execução assumiu esta instalação: nada foi apagado nem renomeado.");
      }
      return fazer(conexao);
    },
  );
}
