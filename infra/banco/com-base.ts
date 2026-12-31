/**
 * Roda um comando contra uma base descartável do contêiner desta cópia:
 * `node infra/banco/com-base.ts <comando> [argumentos]`. O comando recebe o ambiente da
 * aplicação, com segredos que só valem nesta execução. No fim, a base é apagada e o
 * contêiner volta a como estava. É o que o roteiro de navegador usa.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { origemDoRoteiro } from "../../packages/testes/portas.ts";
import { conteiner } from "./conteiner.ts";
import { conectar, criarBase } from "./local.ts";

const [comando, ...argumentos] = process.argv.slice(2);
if (!comando) throw new Error("Diga o comando a rodar.");

const { banco: admin, desligar } = conteiner().usar();
const base = `roteiro_${randomBytes(6).toString("hex")}`;
try {
  await criarBase(admin, base);
  const processo = spawn(comando, argumentos, {
    stdio: "inherit",
    env: {
      ...process.env,
      PROVA_ADMIN: JSON.stringify({ ...admin, banco: base }),
      BANCO_SERVICO_URL: `postgresql://app_service@${admin.host}:${admin.porta}/${base}`,
      APP_ORIGEM: process.env.APP_ORIGEM ?? origemDoRoteiro(),
      SESSAO_SEGREDO: randomBytes(32).toString("hex"),
      RECIBO_CHAVE: randomBytes(32).toString("hex"),
    },
  });
  process.exitCode = await new Promise<number>((pronto) => {
    processo.on("error", () => pronto(127));
    processo.on("exit", (codigo) => pronto(codigo ?? 1));
  });
} finally {
  try {
    const conexao = await conectar(admin);
    await conexao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
    await conexao.end();
  } finally {
    desligar?.();
  }
}
