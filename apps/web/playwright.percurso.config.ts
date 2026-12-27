/** Percurso isolado: banco local, provedores e IA simulados, sem credenciais externas. */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exigirPortasLivres, origemDoRoteiro, portas } from "@app/testes/portas";
import { defineConfig } from "@playwright/test";
import type { OpcoesDoRoteiro } from "./roteiro/casca.ts";

const { roteiroNext } = portas();
const origem = origemDoRoteiro();
process.env.MC30_PERCURSO = "1";
const pastaDeUso = process.env.USO_PASTA ?? mkdtempSync(join(tmpdir(), "percurso-mc30-"));
process.env.USO_PASTA = pastaDeUso;
if (process.env.TEST_WORKER_INDEX === undefined) await exigirPortasLivres(roteiroNext);

export default defineConfig<OpcoesDoRoteiro>({
  globalSetup: "./roteiro/aquecer.ts",
  testDir: "./roteiro",
  testMatch: "percurso-dos-77.spec.ts",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/percurso-mc30",
  use: {
    baseURL: origem,
    casca: "next",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  },
  projects: [{ name: "next" }],
  webServer: {
    command: `pnpm exec next dev -H localhost -p ${roteiroNext}`,
    url: `${origem}/entrar`,
    reuseExistingServer: false,
    env: {
      USO_LOCAL: "1",
      USO_DIST: ".next-mc30",
      USO_PASTA: pastaDeUso,
      CRON_SECRET: "segredo-sintetico-do-agendador",
      FN07_ROTEIRO: "1",
      AQUECER_ROTEIROS: "1",
      GMAIL_SIMULADOR_HABILITADO: "1",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
      CONEXOES_CHAVES: `1:${randomBytes(32).toString("base64")}`,
      EMAIL_SEGREDO: `1:${randomBytes(32).toString("hex")}`,
      ...(process.env.CAPTURAS === "1" && {
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=./roteiro/relogio-de-capturas.cjs`,
      }),
    },
  },
});
