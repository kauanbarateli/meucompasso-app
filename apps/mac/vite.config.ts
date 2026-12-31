/** O pacote instalado com o app: as mesmas telas do navegador, sem Next, e a vitrine. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { assinaturaDoProduto } from "./vite.assinatura.ts";

const aqui = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));
const pagina = (nome: string) => aqui(`pacote/${nome}.html`);

const DE_TERCEIRO = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//;
const AVISO = /^(licen[cs]e|notice|copying)/i;

/**
 * Junta, inteiros, os avisos de autoria do que vai dentro do pacote. Biblioteca sem aviso
 * para a compilação.
 */
function avisosDeTerceiros(): Plugin {
  return {
    name: "avisos-de-terceiros",
    generateBundle(_opcoes, saida) {
      const pastas = new Map<string, string>();
      for (const parte of Object.values(saida)) {
        if (parte.type !== "chunk") continue;
        for (const id of parte.moduleIds) {
          const [, pasta, nome] = DE_TERCEIRO.exec(id) ?? [];
          if (pasta && nome && !id.startsWith("\0")) pastas.set(nome, pasta);
        }
      }
      const blocos = [...pastas].sort().map(([nome, pasta]) => {
        const arquivos = readdirSync(pasta).filter((arquivo) => AVISO.test(arquivo));
        if (arquivos.length === 0) this.error(`Sem aviso de licença: ${nome}.`);
        const { version } = JSON.parse(readFileSync(join(pasta, "package.json"), "utf8"));
        const textos = arquivos.map((arquivo) => readFileSync(join(pasta, arquivo), "utf8"));
        return `\n## ${nome} ${version}\n\n${textos.join("\n")}`;
      });
      this.emitFile({
        type: "asset",
        fileName: "licencas.txt",
        source: [readFileSync(aqui("../../packages/ui/LICENCAS.txt"), "utf8"), ...blocos].join(
          "\n",
        ),
      });
    },
  };
}

export default defineConfig({
  root: aqui("pacote"),
  envDir: false,
  plugins: [{
    name: "dados-de-ensaio",
    enforce: "pre",
    transform(code, id) {
      if(id.endsWith("/packages/cliente/mac.ts")) return code.replace("const { webkit } = globalThis as", "const { mock41: webkit } = globalThis as");
      if(id.includes("/apps/web/roteiro/memoria/")) return code.replaceAll("sessionStorage.", "window.store41.");
    }
  },
avisosDeTerceiros(), assinaturaDoProduto()],
  build: {
    // O WebKit do macOS 13.3, o mais antigo que o app aceita.
    target: "safari16.4",
    // Capas pequenas via data: cabem na política do pacote e dispensam um tipo no leitor nativo.
    assetsInlineLimit: (arquivo, dados) =>
      arquivo.endsWith(".webp") && dados.length <= 16 * 1024 ? true : undefined,
    outDir: aqui("../../dist/mac/pacote"),
    emptyOutDir: true,
    rollupOptions: { input: { index: pagina("index"), vitrine: pagina("vitrine") } },
  },
});
