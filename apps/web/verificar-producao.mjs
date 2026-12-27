import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { verificarArmazenamentoReal } from "./servidor/configuracao-do-armazenamento.ts";

const armazenamento = verificarArmazenamentoReal(process.env);
if (armazenamento.situacao === "incompleta") {
  throw new Error(
    `Configuração de armazenamento incompleta: ${armazenamento.variaveis.join(", ")}.`,
  );
}

const [manifesto = new URL("./.next/server/app-paths-manifest.json", import.meta.url), pasta] =
  process.argv.slice(2);
const rotas = JSON.parse(readFileSync(manifesto, "utf8"));
for (const rota of ["/vitrine/page", "/isolada/page"]) {
  if (rota in rotas) throw new Error(`A rota de demonstração ${rota} entrou na produção.`);
}

// A lista de senhas vazadas é só do servidor. A sentinela vem dentro dela.
const estaticos =
  pasta ?? (process.argv[2] ? null : fileURLToPath(new URL("./.next/static", import.meta.url)));
if (estaticos && existsSync(estaticos)) {
  for (const entrada of readdirSync(estaticos, { recursive: true, withFileTypes: true })) {
    if (!entrada.isFile()) continue;
    const arquivo = join(entrada.parentPath, entrada.name);
    if (readFileSync(arquivo, "utf8").includes("sentinela-da-lista-de-senhas")) {
      throw new Error(`A lista de senhas entrou no que vai ao navegador: ${arquivo}`);
    }
  }
}
