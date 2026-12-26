/** O mesmo roteiro nas duas cascas, com um navegador de cada vez. */
import { exigirPortasLivres, origemDoRoteiro, portas } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import type { OpcoesDoRoteiro } from "./roteiro/casca.ts";

const { roteiroNext, roteiroMemoria } = portas();
const NEXT = origemDoRoteiro();
const MEMORIA = `http://127.0.0.1:${roteiroMemoria}`;
const TELA = { width: 1440, height: 900 };
const CHROMIUM_EM_PORTUGUES = { launchOptions: { args: ["--lang=pt-BR"] } };

// Antes de o Playwright subir os servidores; os trabalhadores releem este arquivo com eles no ar.
if (process.env.TEST_WORKER_INDEX === undefined) {
  await exigirPortasLivres(roteiroNext, roteiroMemoria);
}

export default defineConfig<OpcoesDoRoteiro>({
  testDir: "./roteiro",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/roteiro",
  use: { locale: "pt-BR", viewport: TELA },
  projects: [
    { name: "next", use: { ...CHROMIUM_EM_PORTUGUES, baseURL: NEXT, casca: "next" } },
    { name: "memoria", use: { ...CHROMIUM_EM_PORTUGUES, baseURL: MEMORIA, casca: "memoria" } },
    // O WebKit também confere a sessão, o Painel e as janelas na casca web.
    {
      name: "next-safari",
      testMatch: [
        "aceite.spec.ts",
        "cadastro.spec.ts",
        "sessao-rascunho.spec.ts",
        "cobertura.spec.ts",
        "historico-de-janela.spec.ts",
        "painel.spec.ts",
        "tarefas*.spec.ts",
      ],
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: NEXT, casca: "next" },
    },
    // O motor do Safari, que é o da casca do Mac, trata foco e diálogo do seu jeito.
    {
      name: "safari",
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: MEMORIA, casca: "memoria" },
    },
  ],
  webServer: [
    {
      command: `pnpm exec next start -H localhost -p ${roteiroNext}`,
      url: `${NEXT}/entrar`,
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite preview --config vite.roteiro.config.ts --host 127.0.0.1 --port ${roteiroMemoria}`,
      url: MEMORIA,
      reuseExistingServer: false,
    },
  ],
});
