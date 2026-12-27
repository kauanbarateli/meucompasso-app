import { exigirPortasLivres, origemDoRoteiro, portas } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import type { OpcoesDoRoteiro } from "./roteiro/casca.ts";

const { roteiroNext } = portas();
const baseURL = origemDoRoteiro();

if (process.env.TEST_WORKER_INDEX === undefined) {
  await exigirPortasLivres(roteiroNext);
}

/** Capturas locais com a casca web. O roteiro de produção roda na configuração geral. */
export default defineConfig<OpcoesDoRoteiro>({
  testDir: "./roteiro",
  testMatch: "senha.spec.ts",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  use: {
    baseURL,
    casca: "next",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: "senha-chromium" },
    { name: "senha-safari", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: `pnpm exec next dev -H localhost -p ${roteiroNext}`,
    url: `${baseURL}/entrar`,
    reuseExistingServer: false,
    env: { FN07_ROTEIRO: "1" },
    timeout: 90_000,
  },
});
