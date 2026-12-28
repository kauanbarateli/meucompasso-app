/** O roteiro de `@app/web`, o mesmo, contra o pacote do Mac com a ponte simulada. */
import { portas } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import type { OpcoesDoRoteiro } from "../web/roteiro/casca.ts";

const { roteiroMac } = portas();
const PACOTE = `http://127.0.0.1:${roteiroMac}`;
const TELA = { width: 1440, height: 900 };
// Os dois cenários da casca em memória que a do Mac não roda, cada um com a sua prova em
// `roteiro/casca.spec.ts`. A memória não cobre a tela quando a sessão é recusada; a do Mac cobre.
const SEM_COBERTURA = /consulta sem sessão não tira ninguém da tela/;
// A memória segura a janela por um sinal de prova; a do Mac segura enquanto está coberta.
const SEGURADA_POR_FORA = /a casca pode segurar a janela por fora/;
const SO_NA_MEMORIA = [SEM_COBERTURA, SEGURADA_POR_FORA];

export default defineConfig<OpcoesDoRoteiro>({
  testDir: "../web/roteiro",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/roteiro-mac",
  use: {
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    viewport: TELA,
    baseURL: PACOTE,
    casca: "memoria",
  },
  projects: [
    { name: "mac-chromium", grepInvert: SO_NA_MEMORIA },
    // O motor do Safari é o que desenha a janela do app.
    {
      name: "mac-webkit",
      grepInvert: SO_NA_MEMORIA,
      use: { ...devices["Desktop Safari"], viewport: TELA },
    },
    // A reentrada, a leitura sem internet e a entrada se provam nos dois motores: as fotos saem
    // do Chromium.
    {
      name: "mac-casca-chromium",
      testDir: "./roteiro",
      grep: /entrar de novo|lê a cópia|estado sem conta/,
      use: { viewport: TELA },
    },
    {
      name: "mac-casca",
      testDir: "./roteiro",
      use: { ...devices["Desktop Safari"], viewport: TELA },
    },
  ],
  // Porta desta cópia. Ocupada, o Playwright recusa, e o Vite não troca de porta calado.
  webServer: {
    command: `pnpm exec vite preview --config vite.roteiro.config.ts --host 127.0.0.1 --port ${roteiroMac} --strictPort`,
    url: PACOTE,
    reuseExistingServer: false,
  },
});
