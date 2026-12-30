import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const aqui = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));

/** O menu e a entrada usam os mesmos dois arquivos da web, inclusive sem rede. */
export function assinaturaDoProduto(): Plugin {
  const { brand } = JSON.parse(readFileSync(aqui("../../produto.json"), "utf8")) as {
    brand: { wordmark?: string | null; icon?: string | null };
  };
  const files = new Set([brand.wordmark, brand.icon].map((path) => path?.replace(/^\.?\//, "")));
  return {
    name: "assinatura-do-produto",
    generateBundle() {
      for (const fileName of files) {
        if (!fileName) continue;
        const source = readFileSync(aqui(`../web/public/${fileName}`));
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}
