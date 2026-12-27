import { randomBytes } from "node:crypto";
import type pg from "pg";
import type { Armazem } from "./armazem.ts";
import { identificador } from "./catalogo.ts";
import { montar } from "./montagem.ts";
import type { Ponto } from "./ponto.ts";
import type { Servidor } from "./servidor.ts";

export interface Conferencia {
  duracaoMs: number;
  bancoBytesMaximoAmostrado: number;
  bancoComWalBytesMaximoAmostrado: number;
}

async function donoMarcado(admin: pg.Client, origem: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(origem)) {
    throw new Error("A oficina recebeu uma identidade de origem inválida.");
  }
  const dono = `recovery_check_${origem.replaceAll("-", "")}`;
  const marca = `recovery.office:${origem}`;
  const papel = `SELECT oid, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
                         shobj_description(oid, 'pg_authid') AS marca
                   FROM pg_roles WHERE rolname = $1`;
  let { rows } = await admin.query(papel, [dono]);
  if (!rows.length) {
    // A criação e a marca são atômicas, e o dono já é atribuído ao criar a base.
    await admin.query("BEGIN");
    await admin.query(`CREATE ROLE ${identificador(dono)} NOLOGIN`);
    await admin.query(`COMMENT ON ROLE ${identificador(dono)} IS '${marca}'`);
    await admin.query("COMMIT");
    ({ rows } = await admin.query(papel, [dono]));
  }
  const atual = rows[0];
  if (
    atual?.marca !== marca ||
    atual.rolcanlogin ||
    atual.rolsuper ||
    atual.rolcreatedb ||
    atual.rolcreaterole
  ) {
    throw new Error("O papel da oficina do destino não pertence a esta rotina.");
  }
  return { dono, oid: atual.oid };
}

/** O nome limita o conjunto. Só a marca de dono prova que uma base pertence à oficina. */
async function removerSobras(admin: pg.Client, dono: string) {
  const { rows } = await admin.query<{ datname: string }>(
    `SELECT datname FROM pg_database
      WHERE datdba = $1 AND datname ~ '^recovery_check_[0-9a-f]{24}$'`,
    [dono],
  );
  for (const { datname } of rows) {
    await admin.query(`DROP DATABASE ${identificador(datname)} WITH (FORCE)`);
  }
}

export async function comBaseDaOficina<T>(
  oficina: Servidor,
  origem: string,
  usar: (base: Servidor, dono: string) => Promise<T>,
): Promise<T> {
  const admin = await oficina.administrar("postgres");
  try {
    await admin.query("SELECT pg_advisory_lock(hashtextextended('recovery.office', 0))");
    const { dono, oid } = await donoMarcado(admin, origem);
    await removerSobras(admin, oid);
    try {
      return await usar(oficina.naBase(`recovery_check_${randomBytes(12).toString("hex")}`), dono);
    } finally {
      await removerSobras(admin, oid);
    }
  } finally {
    await admin.end();
  }
}

export async function conferirMontagem(
  armazem: Armazem,
  oficina: Servidor,
  ponto: Ponto,
  conferir: (conexao: pg.Client) => Promise<void>,
  antesDoUltimoTrecho?: (conexao: pg.Client) => Promise<void>,
): Promise<Conferencia> {
  const inicio = performance.now();
  let bancoBytesMaximoAmostrado = 0;
  let bancoComWalBytesMaximoAmostrado = 0;
  const medir = async (conexao: pg.Client) => {
    const { rows } = await conexao.query<{ banco: string; wal: string }>(
      `SELECT pg_database_size(current_database())::text AS banco,
              (SELECT coalesce(sum(size), 0)::text FROM pg_ls_waldir()) AS wal`,
    );
    const banco = Number(rows[0]?.banco);
    bancoBytesMaximoAmostrado = Math.max(bancoBytesMaximoAmostrado, banco);
    bancoComWalBytesMaximoAmostrado = Math.max(
      bancoComWalBytesMaximoAmostrado,
      banco + Number(rows[0]?.wal),
    );
  };
  await comBaseDaOficina(oficina, ponto.origin, async (base, dono) => {
    await montar(armazem, base, ponto, { dono, medir, antesDoUltimoTrecho });
    const conexao = await base.administrar();
    try {
      await conferir(conexao);
      await medir(conexao);
    } finally {
      await conexao.end();
    }
  });
  return {
    duracaoMs: Math.round(performance.now() - inicio),
    bancoBytesMaximoAmostrado,
    bancoComWalBytesMaximoAmostrado,
  };
}
