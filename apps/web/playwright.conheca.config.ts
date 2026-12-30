import { exigirPortasLivres, portas } from "@app/testes/portas";
import { defineConfig } from "@playwright/test";

const { pagina } = portas();
const ENDERECO = `http://127.0.0.1:${pagina}`;

// Antes de o Playwright subir os servidores; os trabalhadores releem este arquivo com eles no ar.
if (process.env.TEST_WORKER_INDEX === undefined) await exigirPortasLivres(pagina);

export default defineConfig({
  testDir: "./e2e",
  testMatch: "conheca.spec.ts",
  workers: 1,
  use: {
    baseURL: ENDERECO,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    trace: "retain-on-failure",
  },
  webServer: {
    // Capturas já geradas por conheca:imagens. Medir a compilação que vai para o site.
    command: `pnpm build && pnpm exec next start -H 127.0.0.1 -p ${pagina}`,
    timeout: 300_000,
    url: ENDERECO,
    reuseExistingServer: false,
    // Diferente do endereço do teste, para o canônico só poder ter vindo daqui.
    env: { APP_ORIGEM: "https://exemplo.test", CADASTRO_ABERTO: "nao" },
  },
});
