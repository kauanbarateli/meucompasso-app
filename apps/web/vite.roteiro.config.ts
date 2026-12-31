/** A segunda casca, só para o roteiro: as mesmas telas num pacote, sem Next. */
import { defineConfig } from "vite";

export default defineConfig({
  root: "roteiro/memoria",
  base: "./",
  publicDir: "../../public",
  envDir: false,
  build: { outDir: "../../../../dist/roteiro-memoria", emptyOutDir: true },
});
