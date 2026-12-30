// capturas: MC30-01R --project=memoria
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";

test("gera as imagens e confere a página pública", () => {
  test.setTimeout(1_500_000);
  const web = join(dirname(fileURLToPath(import.meta.url)), "..");
  const origem = join(web, "telas/conheca");
  const destino = join(web, "../../test-results/fidelidade/MS24Q");
  mkdirSync(destino, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, OP10_CAPTURAS: destino };
  for (const nome of Object.keys(env)) {
    if (/^(TEST_|PLAYWRIGHT_|PW_|CAPTURAS$|NODE_OPTIONS$)/.test(nome)) delete env[nome];
  }
  const rodar = (nome: string, programa: string, partes: string[]) => {
    const feito = spawnSync(programa, partes, {
      cwd: web,
      encoding: "utf8",
      env,
      maxBuffer: 1 << 28,
    });
    writeFileSync(
      join(destino, `${nome}.txt.png`),
      `saída ${feito.status}\n${feito.stdout}\n${feito.stderr}`,
    );
  };
  rodar("registro-imagens", "node", ["telas/conheca/gerar-imagens.ts"]);
  for (const nome of readdirSync(origem).filter((um) => /\.(webp|png)$/.test(um))) {
    copyFileSync(join(origem, nome), join(destino, `${nome}.png`));
  }
  rodar("registro-pagina", "pnpm", [
    "exec",
    "playwright",
    "test",
    "--config",
    "playwright.conheca.config.ts",
    "--reporter=list",
  ]);
});
