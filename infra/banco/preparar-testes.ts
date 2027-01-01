/**
 * Preparação das suítes que usam banco (`*.banco.test.ts`). Usa o contêiner desta cópia,
 * subindo-o se preciso, cria do zero uma base modelo com as migrações de agora e desfaz no
 * fim só o que criou.
 */
import { randomBytes } from "node:crypto";
import type { TestProject } from "vitest/node";
import { type BancoLocal, exigirBancoLocal } from "../../packages/testes/banco-local.ts";
import { conteiner } from "./conteiner.ts";
import { conectar, criarBase } from "./local.ts";

/**
 * Copiar uma base exige que ninguém esteja nela. Fechado, o modelo recusa quem tentar entrar,
 * com o nome e a linha, em vez de fazer falhar ao acaso a cópia de outro teste.
 */
async function fecharParaConexoes(admin: BancoLocal, modelo: string) {
  const conexao = await conectar(admin);
  try {
    await conexao.query(`ALTER DATABASE ${modelo} ALLOW_CONNECTIONS false`);
  } finally {
    await conexao.end();
  }
}

export default async function preparar(projeto: TestProject) {
  // Endereço informado de fora precisa ser local antes de qualquer conexão.
  const informado = process.env.DATABASE_URL;
  const { banco: admin, desligar } = informado
    ? { banco: exigirBancoLocal(informado), desligar: null }
    : conteiner().usar();

  const modelo = `modelo_${randomBytes(6).toString("hex")}`;
  try {
    await criarBase(admin, modelo);
    await fecharParaConexoes(admin, modelo);
  } catch (erro) {
    desligar?.();
    throw erro;
  }
  projeto.provide("banco", { ...admin, banco: modelo });

  return async () => {
    try {
      const conexao = await conectar(admin);
      await conexao.query(`DROP DATABASE IF EXISTS ${modelo} WITH (FORCE)`);
      await conexao.end();
    } finally {
      desligar?.();
    }
  };
}
