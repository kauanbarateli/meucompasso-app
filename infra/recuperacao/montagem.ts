/**
 * Põe um ponto em uma base nova: a cópia completa e, por cima, os trechos. Serve à
 * restauração, à conferência do candidato e ao ponto do dia.
 */
import type pg from "pg";
import type { Armazem } from "./armazem.ts";
import { identificador } from "./catalogo.ts";
import type { Papel, Ponto } from "./ponto.ts";
import { DONO, type Servidor } from "./servidor.ts";
import { aplicar } from "./trecho.ts";

/** Os papéis são do servidor inteiro: cria o que faltar, sem mexer no que já existe. */
async function criarPapeis(conexao: pg.Client, papeis: Papel[]) {
  const { rows } = await conexao.query("SELECT rolname FROM pg_roles");
  const existentes = new Set(rows.map((r) => r.rolname));
  const novos = papeis.filter((p) => !existentes.has(p.name));
  for (const papel of novos) {
    const atributos = [
      papel.login ? "LOGIN" : "NOLOGIN",
      papel.bypass_rls ? "BYPASSRLS" : "NOBYPASSRLS",
      papel.create_role ? "CREATEROLE" : "NOCREATEROLE",
      "NOSUPERUSER NOCREATEDB NOINHERIT",
    ];
    await conexao.query(`CREATE ROLE ${identificador(papel.name)} ${atributos.join(" ")}`);
  }
  for (const papel of novos) {
    for (const { role, inherit, set } of papel.member_of) {
      await conexao.query(
        `GRANT ${identificador(role)} TO ${identificador(papel.name)} WITH INHERIT ${inherit}, SET ${set}`,
      );
    }
  }
}

/** Cria a base, fechada para o serviço, e põe nela o ponto. */
export async function montar(
  armazem: Armazem,
  destino: Servidor,
  ponto: Ponto,
  opcoes: {
    dono?: string;
    medir?: (conexao: pg.Client) => Promise<void>;
    antesDoUltimoTrecho?: ((conexao: pg.Client) => Promise<void>) | undefined;
  } = {},
) {
  const base = identificador(destino.base);
  const servidor = await destino.administrar("postgres");
  try {
    await criarPapeis(servidor, ponto.roles);
    // Base que já existe faz falhar: nada é restaurado por cima.
    await servidor.query(
      `CREATE DATABASE ${base} OWNER ${identificador(opcoes.dono ?? DONO)} ALLOW_CONNECTIONS false`,
    );
    await servidor.query(`REVOKE CONNECT ON DATABASE ${base} FROM PUBLIC, app_service`);
    await servidor.query(`ALTER DATABASE ${base} ALLOW_CONNECTIONS true`);
  } finally {
    await servidor.end();
  }
  destino.pgRestore(armazem.ler(ponto.full));

  const conexao = await destino.administrar();
  try {
    const { rows } = await conexao.query<{ id: string }>("SELECT id FROM recovery.origin");
    if (rows[0]?.id !== ponto.origin) throw new Error("A base restaurada pertence a outra origem.");
    await opcoes.medir?.(conexao);
    for (const [indice, trecho] of ponto.segments.entries()) {
      if (indice === ponto.segments.length - 1) await opcoes.antesDoUltimoTrecho?.(conexao);
      await aplicar(conexao, armazem.ler(trecho));
      await opcoes.medir?.(conexao);
    }
  } finally {
    await conexao.end();
  }
}
