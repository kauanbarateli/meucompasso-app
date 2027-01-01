import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Só fotografia de prova. Nunca entra na construção.
export default defineConfig({
  envDir: false,
  publicDir: false,
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    target: "safari16.4",
    lib: {
      entry: fileURLToPath(new URL("./local/Provas/junta.ts", import.meta.url)),
      name: "NoteProof",
      formats: ["iife"],
      fileName: () => "note-area.js",
    },
  },
});
