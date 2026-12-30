import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const aqui = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));

/**
 * Pacote.swift também entrega style-src 'self' no SVG. A marca precisa funcionar
 * mesmo sem o <style> interno e sem herdar o color-scheme do documento no WebKit.
 */
function separarTemas(svg: string) {
  const estilo =
    /<style>\s*@media\s*\(prefers-color-scheme:\s*dark\)\s*\{([\s\S]*?)\}\s*<\/style>/.exec(svg);
  if (!estilo?.[1]) throw new Error("Falta a paleta Grafite da assinatura.");
  const claro = svg.replace(estilo[0], "");
  const cores = new Map<string, string>();
  for (const [, classe, cor] of estilo[1].matchAll(
    /\.([\w-]+)\s*\{\s*fill:\s*(#[\da-f]{6});?\s*\}/gi,
  )) {
    if (classe && cor) cores.set(classe, cor);
  }
  const grafite = claro.replace(/<path\b[^>]+>/g, (traco) => {
    const classe = /class="([^"]+)"/.exec(traco)?.[1];
    const cor = classe && cores.get(classe);
    if (!cor || !traco.includes('fill="')) throw new Error("Traço da assinatura sem cor.");
    return traco.replace(/fill="[^"]+"/, `fill="${cor}"`);
  });
  return { claro, grafite };
}

/** O menu e a entrada usam os mesmos dois arquivos da web, inclusive sem rede. */
export function assinaturaDoProduto(): Plugin {
  const { brand } = JSON.parse(readFileSync(aqui("../../produto.json"), "utf8")) as {
    brand: { wordmark?: string | null; icon?: string | null };
  };
  const assinatura = brand.wordmark?.replace(/^\.?\//, "");
  const files = new Set([assinatura, brand.icon?.replace(/^\.?\//, "")]);
  return {
    name: "assinatura-do-produto",
    transformIndexHtml() {
      if (!assinatura) return;
      return [{ tag: "link", attrs: { rel: "stylesheet", href: "/assinatura-mac.css" } }];
    },
    generateBundle() {
      for (const fileName of files) {
        if (!fileName) continue;
        const source = readFileSync(aqui(`../web/public/${fileName}`));
        this.emitFile({ type: "asset", fileName, source });
        if (fileName !== assinatura) continue;
        for (const [tema, desenho] of Object.entries(separarTemas(source.toString("utf8")))) {
          this.emitFile({ type: "asset", fileName: `assinatura-${tema}.svg`, source: desenho });
        }
        // Troca só o desenho da assinatura. O nome acessível, o src original e
        // o ícone quadrado dos menus compactos continuam com a peça compartilhada.
        const marca = `img.menu-assinatura[src$="/${assinatura}"]`;
        this.emitFile({
          type: "asset",
          fileName: "assinatura-mac.css",
          source: `
${marca} { content: url("./assinatura-claro.svg"); }
:root[data-mc-theme="grafite"] ${marca} { content: url("./assinatura-grafite.svg"); }
@media (prefers-color-scheme: dark) {
  :root:not([data-mc-theme]) ${marca} { content: url("./assinatura-grafite.svg"); }
}
`,
        });
      }
    },
  };
}
