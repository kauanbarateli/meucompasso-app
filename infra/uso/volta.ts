/**
 * O passo da volta a uma cópia que reaplica as exclusões anotadas fora do banco. Roda sobre a base
 * restaurada, antes de ela passar a valer: `node infra/uso/volta.ts <pasta do ambiente>`.
 *
 * - **Ameaça:** a cópia é de antes da exclusão, e voltar a ela devolveria a conta apagada.
 * - **Limite:** só o que o ambiente anota no arquivo. Os bytes dos arquivos saem depois, pela fila
 *   de remoção do banco, como na exclusão normal.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { refazerIndiceDaBusca } from "../recuperacao/busca.ts";
import { type Exclusao, exigirSoIdentificadores, reaplicar } from "../recuperacao/exclusoes.ts";
import { ARQUIVO_DAS_EXCLUSOES, BASE, PORTA_DO_BANCO } from "./regras.ts";
import { senhaDe } from "./senha.ts";

/** Sem arquivo, nada foi excluído. Uma linha ilegível para tudo: ela pode ser uma exclusão. */
function lerRegistro(caminho: string): Exclusao[] {
  let texto: string;
  try {
    texto = readFileSync(caminho, "utf8");
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw erro;
  }
  return texto.split("\n").flatMap((linha, indice) => {
    if (!linha) return [];
    try {
      const { quando: _, ...exclusao } = JSON.parse(linha);
      exigirSoIdentificadores(exclusao);
      return [exclusao as Exclusao];
    } catch (erro) {
      throw new Error(`Não entendi a linha ${indice + 1} de ${caminho}.`, { cause: erro });
    }
  });
}

/** Quantas exclusões tiveram o que apagar. A conexão é de superusuário. */
export async function reaplicarNaVolta(conexao: pg.Client, arquivo: string, agora = new Date()) {
  const { reaplicadas } = await reaplicar(conexao, lerRegistro(arquivo));
  const busca = await conexao.query<{ existe: string | null }>(
    "SELECT to_regclass('public.search_entries')::text AS existe",
  );
  // O que a reaplicação apagou por fora dos comandos ainda está nas palavras do índice.
  if (reaplicadas && busca.rows[0]?.existe) await refazerIndiceDaBusca(conexao, agora);
  return reaplicadas;
}

if (import.meta.main) {
  const pasta = process.argv[2];
  if (!pasta) throw new Error("Diga a pasta do ambiente.");
  const senha = senhaDe(pasta, "postgres");
  const conexao = new pg.Client({
    host: "127.0.0.1",
    port: PORTA_DO_BANCO,
    database: `${BASE}_volta`,
    user: "postgres",
    ...(senha && { password: senha }),
  });
  await conexao.connect();
  try {
    const reaplicadas = await reaplicarNaVolta(conexao, join(pasta, ARQUIVO_DAS_EXCLUSOES));
    console.log(`Exclusões reaplicadas na cópia: ${reaplicadas}.`);
  } finally {
    await conexao.end();
  }
}
