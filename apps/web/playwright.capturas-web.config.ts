import { origemDoRoteiro } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import roteiro from "./playwright.roteiro.config.ts";
import type { OpcoesDoRoteiro } from "./roteiro/casca.ts";

/** O percurso real de cadastro e Painel, nos dois motores, com a mesma casca web. */
export default defineConfig<OpcoesDoRoteiro>({
  ...roteiro,
  testMatch: "**/capturas-percurso.spec.ts",
  projects: [
    {
      name: "web-chromium",
      use: { baseURL: origemDoRoteiro(), casca: "next", viewport: { width: 1440, height: 900 } },
    },
    {
      name: "web-webkit",
      use: {
        ...devices["Desktop Safari"],
        baseURL: origemDoRoteiro(),
        casca: "next",
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
