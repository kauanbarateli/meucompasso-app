import { defineConfig } from "vite";

export default defineConfig({
  envDir: false,
  build: {
    rollupOptions: {
      input: {
        vitrine: "vitrine.html",
        confirmacao: "vitrine-confirmacao.html",
        isolada: "isolada.html",
      },
    },
    outDir: "../../dist/vitrine",
    emptyOutDir: true,
  },
});
