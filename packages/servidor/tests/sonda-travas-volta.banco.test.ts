/**
 * REV2-MC03-03. Copiar para packages/servidor/tests/ em 262f0117 e rodar:
 *   pnpm vitest run --project banco packages/servidor/tests/sonda-travas-volta.banco.test.ts
 * Força a ordem das travas entre a confirmação da troca de e-mail e quem trava a credencial.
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

/** Uma troca pedida, com o link do endereço novo na mão. */
async function comTroca() {
  const p = await pessoa();
  const novo = emailNovo();
  const pedida = await ambiente.identidade.trocarEmail(p.titular, novo, SENHA, agora());
  const prova = await ambiente.identidade.confirmacaoDeEmail.emitir(p.titular, agora());
  if (pedida !== "ok" || prova?.tipo !== "troca") throw new Error(`troca sintética: ${pedida}`);
  const confirmar = () =>
    fim(
      ambiente.identidade.confirmacaoDeEmail.confirmar(p.titular, { token: prova.token }, agora()),
      String,
    );
  return { ...p, novo, confirmar };
}
const emitir = (email: string) => ambiente.identidade.senhas.emitirRecuperacao(email, agora(), 3600);
const redefinir = (token: string) =>
  fim(
    ambiente.identidade.senhas.redefinirSenha({ token, senha: NOVA, agora: agora() }, () => null),
    (r) => r.situacao,
  );
const segurarPessoa = (titular: string) =>
  segurar('SELECT 1 FROM identity."user" WHERE id = $1 FOR UPDATE', [titular]);

it("T3 entrada contra confirmação da troca", { timeout: 30_000 }, async () => {
  const p = await comTroca();
  const soltar = await segurar('LOCK TABLE identity."session" IN SHARE MODE');
  const entrada = fim(ambiente.identidade.entrar({ email: p.email, senha: SENHA }), () => "ok");
  await dormir(1000);
  const confirmada = p.confirmar();
  await dormir(1000);
  await soltar();
  throw new Error(`SONDA T3 entrar=${await entrada} confirmar=${await confirmada}`);
});

it("T4 troca de senha contra confirmação da troca", { timeout: 30_000 }, async () => {
  const p = await comTroca();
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
  const confirmada = p.confirmar();
  await dormir(1000);
  await soltar();
  throw new Error(`SONDA T4 trocar senha=${await senha} confirmar=${await confirmada}`);
});

it("T5 link antigo usado junto com a confirmação", { timeout: 30_000 }, async () => {
  const linhas: string[] = [];
  for (const primeiro of ["link", "confirmação"]) {
    const p = await comTroca();
    const token = (await emitir(p.email)) ?? "";
    const soltar = await segurarPessoa(p.titular);
    const ordem = primeiro === "link" ? [() => redefinir(token), p.confirmar] : [p.confirmar, () => redefinir(token)];
    const saidas = [];
    for (const passo of ordem) {
      saidas.push(passo());
      await dormir(1000);
    }
    await soltar();
    linhas.push(`${primeiro} primeiro: ${(await Promise.all(saidas)).join(" e ")}`);
  }
  throw new Error(`SONDA T5\n${linhas.join("\n")}`);
});

it("T6 link emitido enquanto a confirmação corre", { timeout: 30_000 }, async () => {
  const p = await comTroca();
  const soltar = await segurarPessoa(p.titular);
  const confirmada = p.confirmar();
  await dormir(1000);
  const emissao = emitir(p.email);
  await dormir(1000);
  await soltar();
  const depois = await confirmada;
  const token = await emissao;
  const vale = token ? await ambiente.identidade.senhas.conferirRecuperacao(token, agora()) : false;
  throw new Error(
    `SONDA T6 confirmar=${depois} emitiu=${Boolean(token)} vale=${vale} redefinir=${token ? await redefinir(token) : "sem link"}`,
  );
});
