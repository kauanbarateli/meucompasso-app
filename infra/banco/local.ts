/** O Postgres desta máquina: a conexão, o papel que migra e a criação de um banco. */
import { readFileSync } from "node:fs";
import pg from "pg";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { migrar } from "./migrar.ts";

export async function conectar(
  banco: BancoLocal,
  usuario = banco.usuario,
  base = banco.banco,
  options?: string,
) {
  const conexao = new pg.Client({
    host: banco.host,
    port: banco.porta,
    user: usuario,
    password: banco.senha,
    database: base,
    options,
  });
  await conexao.connect();
  return conexao;
}

/** Cria a base com o dono que migra e aplica as migrações. */
export async function criarBase(admin: BancoLocal, nome: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(nome)) throw new Error("Nome de base inválido.");
  const superusuario = await conectar(admin);
  try {
    await superusuario.query(readFileSync(new URL("./inicio.sql", import.meta.url), "utf8"));
    await superusuario.query(`CREATE DATABASE ${nome} OWNER app_migrator`);
  } finally {
    await superusuario.end();
  }
  const migrador = await conectar(admin, "app_migrator", nome);
  try {
    await migrar(migrador);
  } finally {
    await migrador.end();
  }
}
