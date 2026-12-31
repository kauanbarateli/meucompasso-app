import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Geradas ou de ferramenta, como no .gitignore: o que a compilação deixa não é código do projeto.
const PASTAS_FORA = new Set([
  ".build",
  ".git",
  ".maestri",
  ".next",
  // O ambiente de uso (`infra/uso`) reveza as duas compilações.
  ".next-uso",
  ".next-uso-b",
  "coverage",
  "dist",
  "node_modules",
  "test-results",
]);
const CAMINHOS_FORA = new Set(["config/fronteiras/exemplos"]);
// `.env*` e `.neon` têm segredo: a verificação nunca os abre.
const ARQUIVOS_FORA =
  /^(\.env.*|\.neon|\.DS_Store|\.git|pnpm-lock\.yaml|next-env\.d\.ts)$|\.(md|txt|tsbuildinfo|png|jpe?g|gif|webp|ico|icns|woff2?|pdf)$/;

export const CODIGO = /\.[cm]?[jt]sx?$/;

/** Arquivos verificados, com caminho relativo à raiz e separado por "/". */
export function listarArquivos(raiz: string, pasta = ""): string[] {
  return readdirSync(join(raiz, pasta), { withFileTypes: true }).flatMap((entrada) => {
    const caminho = pasta ? `${pasta}/${entrada.name}` : entrada.name;
    if (entrada.isDirectory()) {
      const fora = PASTAS_FORA.has(entrada.name) || CAMINHOS_FORA.has(caminho);
      return fora ? [] : listarArquivos(raiz, caminho);
    }
    return ARQUIVOS_FORA.test(entrada.name) ? [] : [caminho];
  });
}

export function ler(raiz: string, caminho: string): string {
  return readFileSync(join(raiz, caminho), "utf8");
}

export function lerJson<T>(raiz: string, caminho: string, ausente: T): T {
  return existsSync(join(raiz, caminho)) ? (JSON.parse(ler(raiz, caminho)) as T) : ausente;
}
