import { randomBytes } from "node:crypto";
import { exigirPortasLivres, origemDoRoteiro, portas } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";

const { roteiroNext } = portas();
const origem = origemDoRoteiro();
const viewport = { width: 1440, height: 900 };

if (process.env.TEST_WORKER_INDEX === undefined) await exigirPortasLivres(roteiroNext);
const matriz = process.env.FN07_MATRIZ === "1";

export default defineConfig({
  globalSetup: "./roteiro/aquecer.ts",
  testDir: "./roteiro-conexoes",
  testMatch: "gmail.roteiro.ts",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/roteiro-mc22-03",
  use: {
    baseURL: origem,
    viewport,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    reducedMotion: "reduce",
  },
  projects: [
    { name: "claro", use: { ...devices["Desktop Chrome"], viewport, colorScheme: "light" } },
    ...(matriz
      ? [
          {
            name: "grafite",
            use: { ...devices["Desktop Chrome"], viewport, colorScheme: "dark" as const },
          },
          {
            name: "safari-claro",
            use: { ...devices["Desktop Safari"], viewport, colorScheme: "light" as const },
          },
          {
            name: "safari-grafite",
            use: { ...devices["Desktop Safari"], viewport, colorScheme: "dark" as const },
          },
        ]
      : []),
  ],
  webServer: {
    command: `pnpm dev -p ${roteiroNext}`,
    url: `${origem}/entrar`,
    env: {
      FN07_ROTEIRO: "1",
      AQUECER_ROTEIROS: "1",
      GMAIL_SIMULADOR_HABILITADO: "1",
      CONEXOES_CHAVES: `1:${randomBytes(32).toString("base64")}`,
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
    reuseExistingServer: false,
  },
});
