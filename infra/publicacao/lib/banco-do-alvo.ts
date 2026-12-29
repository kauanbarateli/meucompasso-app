/**
 * A conexão direta de quem migra: a trava de publicação, a prévia, a migração e a pendência, que
 * é a anotação de que não se sabe o que ficou no ar. Ela mora no banco do ambiente porque quem
 * publica não guarda arquivo entre uma vez e outra.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import type { Registro } from "./registro.ts";

const PASTA_DAS_MIGRACOES = "infra/banco/migracoes";

export interface Migrador extends Registro {
  /** As migrações da cópia que o banco ainda não tem. Recusa arquivo aplicado que mudou. */
  pendentes(copia: string): Promise<string[]>;
  /** Aplica com o `migrar` da própria cópia, que é o mesmo dos testes dela. */
  migrar(copia: string): Promise<string[]>;
  /** Se alguma publicação já foi aprovada neste banco. */
  jaPublicou(): Promise<boolean>;
  soltar(): Promise<void>;
}

/** O banco dormindo demora a atender. */
const ESPERA_MS = 30_000;
/** A trava é da conexão: parada por muito tempo, o banco pode encerrá-la. */
const PULSO_MS = 60_000;

/** Uma publicação por vez em cada banco, rode de onde rodar. */
export async function tomarPublicacao(endereco: string): Promise<Migrador> {
  const conexao = new pg.Client({
    connectionString: endereco,
    connectionTimeoutMillis: ESPERA_MS,
  });
  let perdida = false;
  conexao.on("error", () => {
    perdida = true;
  });
  await conexao.connect();
  const { rows } = await conexao.query(
    "SELECT pg_try_advisory_lock(hashtext('publicacao')) AS minha",
  );
  if (rows[0]?.minha !== true) {
    await conexao.end();
    throw new PublicacaoEmCurso();
  }
  // Fora das migrações do produto, como o registro delas: nenhum papel do serviço enxerga.
  await conexao.query(`
    CREATE SCHEMA IF NOT EXISTS publicacao;
    CREATE TABLE IF NOT EXISTS publicacao.pendencia (
      unica boolean PRIMARY KEY DEFAULT true CHECK (unica),
      detalhe text NOT NULL,
      desde timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS publicacao.tiradas (
      versao text PRIMARY KEY,
      desde timestamptz NOT NULL DEFAULT now(),
      confirmada_em timestamptz
    );
    CREATE TABLE IF NOT EXISTS publicacao.provadas (
      versao text NOT NULL,
      implantacao text NOT NULL,
      desde timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (versao, implantacao)
    );
    CREATE TABLE IF NOT EXISTS publicacao.retornos (
      marca text PRIMARY KEY,
      desde timestamptz NOT NULL DEFAULT now()
    );
  `);
  const pulso = setInterval(() => {
    conexao.query("SELECT 1").catch(() => {
      perdida = true;
    });
  }, PULSO_MS);

  const relogio = await conexao.query(
    "SELECT (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS agora",
  );
  const desvio = (relogio.rows[0]?.agora as number) - performance.now();

  const conferirPosse = () => {
    if (perdida) throw new Error("A conexão que segura a publicação caiu. Rode de novo.");
  };

  async function pendentes(copia: string) {
    conferirPosse();
    const registro = await conexao.query("SELECT to_regclass('migrations.applied') AS tabela");
    const aplicadas = new Map<string, string>(
      registro.rows[0]?.tabela
        ? (await conexao.query("SELECT name, checksum FROM migrations.applied")).rows.map(
            ({ name, checksum }) => [name, checksum],
          )
        : [],
    );
    const pasta = join(copia, PASTA_DAS_MIGRACOES);
    return readdirSync(pasta)
      .filter((nome) => nome.endsWith(".sql"))
      .sort()
      .filter((nome) => {
        const anterior = aplicadas.get(nome);
        const resumo = createHash("sha256")
          .update(readFileSync(join(pasta, nome), "utf8"))
          .digest("hex");
        if (anterior && anterior !== resumo) {
          throw new Error(`Migração já aplicada foi alterada: ${nome}. Crie uma nova.`);
        }
        return !anterior;
      });
  }

  async function migrar(copia: string) {
    conferirPosse();
    const aplicar = await import(pathToFileURL(join(copia, "infra/banco/migrar.ts")).href);
    // Esperando uma trava, a migração seguraria atrás dela os pedidos do serviço no ar.
    await conexao.query("SET lock_timeout = '10s'");
    try {
      return await aplicar.migrar(conexao);
    } catch (erro) {
      const { code } = erro as { code?: string };
      if (!code) throw erro;
      // A mensagem do banco pode citar um dado gravado, e esta saída vai para o registro.
      const [arquivo] = await pendentes(copia);
      throw new Error(`${arquivo}: o banco recusou, com o código ${code}. O arquivo foi desfeito.`);
    }
  }

  return {
    pendentes,
    migrar,
    async pendencia() {
      conferirPosse();
      const { rows } = await conexao.query("SELECT detalhe FROM publicacao.pendencia");
      return (rows[0]?.detalhe as string | undefined) ?? null;
    },
    async marcarPendencia(detalhe) {
      conferirPosse();
      await conexao.query(
        `INSERT INTO publicacao.pendencia (detalhe) VALUES ($1)
         ON CONFLICT (unica) DO UPDATE SET detalhe = excluded.detalhe, desde = now()`,
        [detalhe],
      );
    },
    async limparPendencia() {
      conferirPosse();
      await conexao.query("DELETE FROM publicacao.pendencia");
    },
    async tiradas() {
      conferirPosse();
      const { rows } = await conexao.query(
        "SELECT versao FROM publicacao.tiradas WHERE confirmada_em IS NULL ORDER BY versao",
      );
      return rows.map(({ versao }) => versao as string);
    },
    async tirar(versao) {
      conferirPosse();
      await conexao.query(
        `INSERT INTO publicacao.tiradas (versao) VALUES ($1)
         ON CONFLICT (versao) DO UPDATE SET desde = now(), confirmada_em = NULL`,
        [versao],
      );
    },
    async aceitar(versao) {
      conferirPosse();
      await conexao.query("UPDATE publicacao.tiradas SET confirmada_em = now() WHERE versao = $1", [
        versao,
      ]);
    },
    async retornoVisto(marca, origem) {
      conferirPosse();
      // Numa instrução só: ou a marca fica vista e a versão entra, ou nenhuma das duas.
      await conexao.query(
        `WITH novo AS (
           INSERT INTO publicacao.retornos (marca) VALUES ($1) ON CONFLICT DO NOTHING
           RETURNING marca
         )
         INSERT INTO publicacao.tiradas (versao)
         SELECT $2::text FROM novo WHERE $2::text IS NOT NULL
         ON CONFLICT (versao) DO UPDATE SET desde = now(), confirmada_em = NULL`,
        [marca, origem],
      );
    },
    async provada(versao, implantacao) {
      conferirPosse();
      const { rowCount } = await conexao.query(
        "SELECT 1 FROM publicacao.provadas WHERE versao = $1 AND implantacao = $2",
        [versao, implantacao],
      );
      return rowCount === 1;
    },
    async provar(versao, implantacao) {
      conferirPosse();
      await conexao.query(
        `INSERT INTO publicacao.provadas (versao, implantacao) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [versao, implantacao],
      );
    },
    async jaPublicou() {
      conferirPosse();
      const { rowCount } = await conexao.query("SELECT 1 FROM publicacao.provadas LIMIT 1");
      return rowCount === 1;
    },
    agora: async () => performance.now() + desvio,
    async soltar() {
      clearInterval(pulso);
      await conexao.end().catch(() => {});
    },
  };
}

/** Só lê, sem trava: se o ambiente tem publicação indeterminada. */
export async function temPendencia(endereco: string): Promise<boolean> {
  const conexao = new pg.Client({
    connectionString: endereco,
    connectionTimeoutMillis: ESPERA_MS,
  });
  await conexao.connect();
  try {
    const { rows } = await conexao.query("SELECT to_regclass('publicacao.pendencia') AS tabela");
    // Sem a tabela, o ambiente nunca publicou: não há pendência, e nada a provar.
    if (!rows[0]?.tabela) return false;
    return (await conexao.query("SELECT 1 FROM publicacao.pendencia")).rowCount !== 0;
  } finally {
    await conexao.end().catch(() => {});
  }
}

export class PublicacaoEmCurso extends Error {
  constructor() {
    super("Recusado: há outra publicação em curso neste banco.");
    this.name = "PublicacaoEmCurso";
  }
}
