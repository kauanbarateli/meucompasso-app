/**
 * REV-MC03-03. Copiar para packages/servidor/tests/ em 0d8779f4 e rodar:
 *   pnpm vitest run --project banco packages/servidor/tests/sonda-travas.banco.test.ts
 * Força a ordem das travas entre a troca de e-mail e os caminhos que travam a credencial primeiro.
 * Cada caso lança uma vez, de propósito: o resumo do GitHub só mostra falhas.
 */
import { randomUUID } from "node:crypto";
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, it } from "vitest";
import { type Ambiente, ORIGEM } from "../../testes/ambiente.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

const SENHA = "uma frase longa e inventada";
const NOVA = "outra frase longa e inventada";
const agora = () => instante(new Date().toISOString());
const dormir = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));
const emailNovo = () => `${randomUUID()}@exemplo.invalid`;

async function pessoa() {
  const email = emailNovo();
  const titular = await ambiente.identidade.criarAcesso({
    nome: "Pessoa Sintética",
    email,
    senha: SENHA,
  });
  await ambiente.banco.comoPessoa(titular, (tx) =>
    sql`INSERT INTO accounts (owner_id, timezone, created_at) VALUES (${titular}, 'America/Sao_Paulo', now())`.execute(
      tx,
    ),
  );
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    titular,
  ]);
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  return { email, titular, cookie };
}
const erroDe = (erro: unknown): string => {
  const e = erro as { code?: string; cause?: unknown; message?: string };
  return e.code ?? (e.cause ? erroDe(e.cause) : String(e.message).slice(0, 80));
};
const fim = <T>(acao: Promise<T>, ler: (valor: T) => string) =>
  acao.then(ler, (erro) => `ERRO ${erroDe(erro)}`);
const mudarEmail = (p: { titular: string }) =>
  fim(ambiente.identidade.trocarEmail(p.titular, emailNovo(), SENHA, agora()), String);
async function segurar(texto: string, valores: unknown[] = []) {
  const conexao = new pg.Client(ambiente.configuracao("app_migrator"));
  await conexao.connect();
  await conexao.query("BEGIN");
  await conexao.query(texto, valores);
  return async () => {
    await conexao.query("COMMIT");
    await conexao.end();
  };
}

it("T1 troca de senha contra troca de e-mail", { timeout: 30_000 }, async () => {
  const p = await pessoa();
  // A troca de senha já segura a credencial e para na linha da sessão.
  const soltar = await segurar('SELECT 1 FROM identity."session" WHERE "userId" = $1 FOR UPDATE', [
    p.titular,
  ]);
  const senha = fim(
    ambiente.identidade.senhas.trocarSenha(
      new Request(ORIGEM, { headers: { cookie: p.cookie, "x-app-account": p.titular } }),
      { senhaAtual: SENHA, senha: NOVA, agora: agora() },
      () => null,
    ),
    (r) => r.situacao,
  );
  await dormir(1000);
  const email = mudarEmail(p);
  await dormir(1000);
  await soltar();
  throw new Error(`SONDA T1 trocar senha=${await senha} trocar e-mail=${await email}`);
});

it("T2 entrada contra troca de e-mail", { timeout: 30_000 }, async () => {
  const p = await pessoa();
  // A entrada já segura a credencial e para ao gravar a sessão.
  const soltar = await segurar('LOCK TABLE identity."session" IN SHARE MODE');
  const entrada = fim(ambiente.identidade.entrar({ email: p.email, senha: SENHA }), () => "ok");
  await dormir(1000);
  const email = mudarEmail(p);
  await dormir(1000);
  await soltar();
  throw new Error(`SONDA T2 entrar=${await entrada} trocar e-mail=${await email}`);
});
