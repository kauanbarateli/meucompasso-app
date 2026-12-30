import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const aqui = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));

/** A marca que produto.json aponta: o mesmo arquivo que o navegador serve. */
export function assinaturaDoProduto(): Plugin {
  const { brand } = JSON.parse(readFileSync(aqui("../../produto.json"), "utf8")) as {
    brand: { wordmark?: string | null };
  };
  const nome = brand.wordmark?.replace(/^\.?\//, "");
  return {
    name: "assinatura-do-produto",
    generateBundle() {
      if (!nome) return;
      const source = readFileSync(aqui(`../web/public/${nome}`));
      this.emitFile({ type: "asset", fileName: nome, source });
    },
  };
}
