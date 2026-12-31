// capturas: mc30-01ms55antes --project=next
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { type Browser, expect, type Page, test, webkit } from "@playwright/test";
import { type abrirServico, botao, registrar } from "./imagens-privadas.ts";
import { simular } from "./ponte-imagens.ts";

test.skip(process.env.CAPTURAS !== "1", "Só no ensaio isolado do pacote.");
test.use({ launchOptions: { args: [] } });
let navegador: Browser;
let servico: Awaited<ReturnType<typeof abrirServico>> | undefined;
const origem = "http://127.0.0.1:4199";
test.beforeAll(async () => {
  test.setTimeout(180000);
  execFileSync(
    "pnpm",
    ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.roteiro.config.ts"],
    { cwd: fileURLToPath(new URL("../../../", import.meta.url)), stdio: "inherit" },
  );
  navegador = await webkit.launch({ args: [] });
});
test.afterAll(async () => {
  await servico?.parar();
  await navegador?.close();
});
async function pacote(rodar: (page: Page) => Promise<void>) {
  test.setTimeout(120000);
  const page = await navegador.newPage({
    baseURL: origem,
    locale: "pt-BR",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(12000);
  try {
    await page.route("**/*", (rota) => {
      const url = new URL(rota.request().url());
      if (url.origin !== origem) return rota.abort();
      const nome = rota.request().isNavigationRequest() ? "index.html" : url.pathname.slice(1);
      const path = fileURLToPath(new URL(`../../../dist/roteiro-mac/${nome}`, import.meta.url));
      return rota.fulfill({ path });
    });
    await rodar(page);
  } catch (erro) {
    await registrar(page, `mac-falha-${test.info().title.replace(/[^A-Za-z0-9]/g, "_")}`);
    throw erro;
  } finally {
    await page.close();
  }
}

test("pacote · verifica a entrada de Ajustes sem armazenamento", async () => {
  await pacote(async (page) => {
    await simular(page, false);
    await page.getByRole("link", { name: /Minha conta/ }).click();
    await expect(page.getByRole("heading", { name: "Imagem do Painel" })).toBeVisible();
    const controle = botao(page, "Escolher imagem do Painel");
    await page.getByRole("heading", { name: "Imagem do Painel" }).scrollIntoViewIfNeeded();
    await registrar(page, "mac-ajustes-antes", true);
    await expect(controle).toBeEnabled();
  });
});
