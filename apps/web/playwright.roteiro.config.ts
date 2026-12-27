/** O mesmo roteiro nas duas cascas, com um navegador de cada vez. */
import { exigirPortasLivres, origemDoRoteiro, portas } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import type { OpcoesDoRoteiro } from "./roteiro/casca.ts";

const { roteiroNext, roteiroMemoria } = portas();
const NEXT = origemDoRoteiro();
const MEMORIA = `http://127.0.0.1:${roteiroMemoria}`;
const TELA = { width: 1440, height: 900 };
const CHROMIUM_EM_PORTUGUES = { launchOptions: { args: ["--lang=pt-BR"] } };
const capturasDoDrive = process.env.MC21_CAPTURAS === "1";
const capturasDaIa = process.env.MC24_CAPTURAS === "1";
const provaDaGuardaLocal = "**/diagnostico.spec.ts";
const janelasDoDrive = "**/drive-janelas.spec.ts";

// Antes de o Playwright subir os servidores; os trabalhadores releem este arquivo com eles no ar.
if (process.env.TEST_WORKER_INDEX === undefined) {
  await exigirPortasLivres(...(capturasDaIa ? [roteiroMemoria] : [roteiroNext, roteiroMemoria]));
}

export default defineConfig<OpcoesDoRoteiro>({
  testDir: "./roteiro",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/roteiro",
  use: { locale: "pt-BR", timezoneId: "America/Sao_Paulo", viewport: TELA },
  projects: [
    {
      name: "next",
      testIgnore: "**/cor2-quadro.spec.ts",
      // A comparação visual deve existir mesmo se uma prova de janela reprovar.
      ...(capturasDoDrive && { teardown: "drive-janelas-chromium" }),
      use: { ...CHROMIUM_EM_PORTUGUES, baseURL: NEXT, casca: "next" },
    },
    ...(capturasDoDrive
      ? [
          {
            name: "drive-janelas-chromium",
            testMatch: janelasDoDrive,
            teardown: "drive-janelas-webkit",
            use: { ...CHROMIUM_EM_PORTUGUES, baseURL: NEXT, casca: "next" as const },
          },
          {
            name: "drive-janelas-webkit",
            testMatch: janelasDoDrive,
            use: {
              ...devices["Desktop Safari"],
              viewport: TELA,
              baseURL: NEXT,
              casca: "next" as const,
            },
          },
        ]
      : []),
    {
      name: "drive-webkit",
      testMatch: ["**/drive.spec.ts", janelasDoDrive],
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: NEXT, casca: "next" },
    },
    {
      name: "memoria",
      testIgnore: provaDaGuardaLocal,
      use: { ...CHROMIUM_EM_PORTUGUES, baseURL: MEMORIA, casca: "memoria" },
    },
    // O WebKit também confere a sessão, o Painel e as janelas na casca web.
    {
      name: "next-safari",
      testMatch: [
        "aceite.spec.ts",
        provaDaGuardaLocal,
        "aparencia.spec.ts",
        "agenda.spec.ts",
        "reserva.spec.ts",
        "ajustes-ia.spec.ts",
        "cadastro.spec.ts",
        "senha.spec.ts",
        "sessao-rascunho.spec.ts",
        "cobertura.spec.ts",
        "politica.spec.ts",
        "historico-de-janela.spec.ts",
        "painel.spec.ts",
        "tela-estreita.spec.ts",
        "tarefas*.spec.ts",
      ],
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: NEXT, casca: "next" },
    },
    // O motor do Safari, que é o da casca do Mac, trata foco e diálogo do seu jeito.
    {
      name: "safari",
      testIgnore: provaDaGuardaLocal,
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: MEMORIA, casca: "memoria" },
    },
  ],
  webServer: [
    ...(capturasDaIa
      ? []
      : [
          {
            command: `pnpm exec next start -H localhost -p ${roteiroNext}`,
            env: { DIAGNOSTICO_ATIVO: "1" },
            url: `${NEXT}/entrar`,
            reuseExistingServer: false,
          },
        ]),
    {
      command: `pnpm exec vite preview --config vite.roteiro.config.ts --host 127.0.0.1 --port ${roteiroMemoria}`,
      url: MEMORIA,
      reuseExistingServer: false,
    },
  ],
});
