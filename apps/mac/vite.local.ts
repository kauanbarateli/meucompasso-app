import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { assinaturaDoProduto } from "./vite.assinatura.ts";
import { avisosDeTerceiros } from "./vite.config.ts";

export default defineConfig({
  root: fileURLToPath(new URL("local/pagina", import.meta.url)),
  envDir: false,
  plugins: [avisosDeTerceiros(), assinaturaDoProduto()],
  build: {
    target: "safari16.4",
    outDir: fileURLToPath(new URL("../../dist/mac/local", import.meta.url)),
    emptyOutDir: true,
  },
});
