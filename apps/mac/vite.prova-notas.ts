import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Só a janela de ensaio executa este roteiro. A página de entrega continua idêntica.
export default defineConfig({
  envDir: false,
  publicDir: false,
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    target: "safari16.4",
    lib: {
      entry: fileURLToPath(new URL("./local/Provas/area.ts", import.meta.url)),
      name: "NoteProof",
      formats: ["iife"],
      fileName: () => "note-area.js",
    },
  },
});
