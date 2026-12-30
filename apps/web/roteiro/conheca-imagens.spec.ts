// capturas: MS24 --project=memoria
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";

test("gera as imagens da página pública", () => {
  test.setTimeout(600_000);
  const web = join(dirname(fileURLToPath(import.meta.url)), "..");
  const origem = join(web, "telas/conheca");
  const destino = join(web, "../../test-results/fidelidade/MS24");
  const registro = execFileSync("node", ["telas/conheca/gerar-imagens.ts"], {
    cwd: web,
    encoding: "utf8",
  });
  mkdirSync(destino, { recursive: true });
  writeFileSync(join(destino, "registro.txt.png"), registro);
  for (const nome of readdirSync(origem).filter((um) => /\.(webp|png)$/.test(um))) {
    copyFileSync(join(origem, nome), join(destino, `${nome}.png`));
  }
});
