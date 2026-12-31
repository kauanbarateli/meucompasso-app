/**
 * A restauração que um corte deixou para trás, em um processo à parte para o teste poder pausá-la.
 * Recebe o banco, a execução e os dois nomes, avisa onde está e espera cada "vai".
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import type { BancoLocal } from "../../../packages/testes/banco-local.ts";
import { assumir, naVez } from "../troca-de-base.ts";

const { admin, execucao, trava, base, volta } = JSON.parse(process.argv[2] ?? "{}") as {
  admin: BancoLocal;
  execucao: string;
  trava: string;
  base: string;
  volta: string;
};

const linhas = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const dizer = async (onde: string) => {
  console.log(onde);
  await linhas.next();
};

await assumir(admin, execucao, () => readFileSync(trava, "utf8").trim());
await dizer("assumi");
try {
  await naVez(admin, execucao, async (conexao) => {
    await dizer("com a trava");
    await conexao.query(`DROP DATABASE ${base} WITH (FORCE)`);
    await conexao.query(`ALTER DATABASE ${volta} RENAME TO ${base}`);
  });
  console.log("troquei");
} catch (erro) {
  console.log(`parei: ${(erro as Error).message}`);
}
process.exit(0);
