/** Privacidade, termos e contato na compilação de produção, sem banco e sem conta. */
import { exigirPortasLivres, portas } from "@app/testes/portas";
import { defineConfig } from "@playwright/test";

const { pagina } = portas();
const ENDERECO = `http://127.0.0.1:${pagina}`;

// Antes de o Playwright subir os servidores; os trabalhadores releem este arquivo com eles no ar.
if (process.env.TEST_WORKER_INDEX === undefined) await exigirPortasLivres(pagina);

export default defineConfig({
  testDir: "./e2e",
  testMatch: "legal.spec.ts",
  workers: 1,
  forbidOnly: true,
  outputDir: "../../test-results/legal",
  use: { baseURL: ENDERECO, locale: "pt-BR", timezoneId: "America/Sao_Paulo" },
  webServer: {
    command: `pnpm exec next start -H 127.0.0.1 -p ${pagina}`,
    url: `${ENDERECO}/contato`,
    reuseExistingServer: false,
    // Como o ambiente está hoje: sem responsável nem contato definidos.
    env: { RESPONSAVEL_PELOS_DADOS: "", CONTATO_PARA_DADOS: "" },
  },
});
