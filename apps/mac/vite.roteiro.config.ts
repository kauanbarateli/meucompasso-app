/** O pacote do Mac com a ponte simulada, para o roteiro de navegador. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { assinaturaDoProduto } from "./vite.assinatura.ts";

const aqui = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));

export default defineConfig({
  root: aqui("roteiro"),
  envDir: false,
  plugins: [assinaturaDoProduto()],
  build: { outDir: aqui("../../dist/roteiro-mac"), emptyOutDir: true },
});
