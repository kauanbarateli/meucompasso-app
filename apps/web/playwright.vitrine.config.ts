import { exigirPortasLivres, portas } from "@app/testes/portas";
import { defineConfig } from "@playwright/test";

const { vitrineNext, vitrinePacote, vitrineIsolada } = portas();
const NEXT = `http://localhost:${vitrineNext}`;
const PACOTE = `http://127.0.0.1:${vitrinePacote}`;
const ISOLADA = `http://127.0.0.1:${vitrineIsolada}`;

// Antes de o Playwright subir os servidores; os trabalhadores releem este arquivo com eles no ar.
if (process.env.TEST_WORKER_INDEX === undefined) {
  await exigirPortasLivres(vitrineNext, vitrinePacote, vitrineIsolada);
}

export default defineConfig({
  testDir: "./e2e",
  // A página pública e os textos legais têm roteiro próprio e não existem na vitrine.
  testIgnore: ["**/conheca.spec.ts", "**/legal.spec.ts"],
  workers: 1,
  fullyParallel: false,
  projects: [
    { name: "next", use: { baseURL: `${NEXT}/vitrine` } },
    { name: "vite", use: { baseURL: `${PACOTE}/vitrine.html` } },
    {
      name: "webkit-next",
      testMatch: ["**/cor7-foco.spec.ts", "**/cor8.spec.ts"],
      use: { browserName: "webkit", baseURL: `${NEXT}/vitrine` },
    },
    {
      name: "webkit-vite",
      testMatch: ["**/cor7-foco.spec.ts", "**/cor8.spec.ts"],
      use: { browserName: "webkit", baseURL: `${PACOTE}/vitrine.html` },
    },
    {
      name: "vite-dev",
      testMatch: "**/cor7-strict.spec.ts",
      use: { baseURL: `${ISOLADA}/isolada.html` },
    },
  ],
  webServer: [
    {
      command: `pnpm exec vite --config vite.config.ts --host 127.0.0.1 --port ${vitrineIsolada}`,
      url: `${ISOLADA}/isolada.html`,
      reuseExistingServer: false,
    },
    {
      command: `FN03_VITRINE=1 pnpm exec next start -H localhost -p ${vitrineNext}`,
      url: `${NEXT}/vitrine`,
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite preview --config vite.config.ts --host 127.0.0.1 --port ${vitrinePacote}`,
      url: `${PACOTE}/vitrine.html`,
      reuseExistingServer: false,
    },
  ],
});
