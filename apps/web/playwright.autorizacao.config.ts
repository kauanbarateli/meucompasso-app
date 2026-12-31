import { defineConfig } from "@playwright/test";

// Sobe o Postgres desta cópia e o desliga no fim: roda pela mesma fila da suíte.
export default defineConfig({
  testDir: "./e2e-autorizacao",
  globalSetup: "../../infra/banco/preparar-navegador.ts",
  workers: 1,
  fullyParallel: false,
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
