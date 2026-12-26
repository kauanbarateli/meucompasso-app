/**
 * Coberta é como a página com conta nasce: se o arquivo de estilo não chegar, se o trecho do
 * HTML falhar ou se não houver JavaScript, nada da conta aparece.
 */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A cobertura é da casca web.");

const conteudo = (page: Page) => page.locator("[data-com-conta]");
const titulo = (page: Page) => page.getByRole("heading", { name: "Tarefas de hoje" });
/** Pelo texto, e não pelo papel: coberto, o título continua no documento. */
const escrito = (page: Page) => page.locator("h3", { hasText: "Tarefas de hoje" });

const mudarVisibilidade = (page: Page, estado: "hidden" | "visible") =>
  page.evaluate((valor) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => valor });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  }, estado);

async function noPainel(page: Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  return pessoa;
}

async function trocarDeConta(page: Page, { titular }: Acesso, origem: string) {
  await page.request.post("/api/sair", { headers: { origin: origem }, form: { conta: titular } });
  await entrar(await page.context().newPage(), await criarConta());
}

const reterScripts = (page: Page) =>
  page.route("**/_next/static/**/*.js", () => new Promise(() => {}));

test("toda página com dados sai do serviço coberta, e só ela", async ({ page }) => {
  await noPainel(page);
  for (const caminho of [
    ENDERECOS.painel,
    ENDERECOS.tarefas,
    ENDERECOS.ajustes,
    "/primeiro-acesso",
  ]) {
    const html = await (await page.request.get(caminho)).text();
    expect(html, caminho).toContain('<div data-com-conta="" data-sessao-por-conferir="">');
    expect(html, caminho).toContain("<noscript>");
  }
  for (const caminho of ["/entrar", "/termos", "/privacidade", "/conheca"]) {
    const html = await (await page.request.get(caminho)).text();
    expect(html, caminho).not.toContain("data-sessao-por-conferir");
  }
});

test("sem o arquivo de estilo, o que era de A não aparece a B", async ({ page, baseURL }) => {
  await page.route("**/*.css", (rota) => rota.abort());
  const pessoa = await noPainel(page);
  await expect(titulo(page)).toBeVisible();
  await mudarVisibilidade(page, "hidden");
  await expect(escrito(page)).toBeHidden();
  await trocarDeConta(page, pessoa, baseURL as string);

  const recusa = page.waitForResponse("**/api/v1/consultas/minhaConta");
  await mudarVisibilidade(page, "visible");
  expect((await recusa).status()).toBe(401);

  await expect(escrito(page)).toBeHidden();
});

for (const [onde, depoisDe] of [
  ["no começo", "(function () {"],
  ["no meio", 'document.addEventListener("visibilitychange", aoMudar);'],
] as const) {
  test(`o trecho do HTML falha ${onde}: a página continua coberta`, async ({ page }) => {
    await noPainel(page);
    let mexidas = 0;
    await page.route(
      (endereco) => endereco.pathname === ENDERECOS.painel,
      async (rota) => {
        const resposta = await rota.fetch();
        const html = await resposta.text();
        if (html.includes(depoisDe)) mexidas += 1;
        const comFalha = html.replace(depoisDe, `${depoisDe} throw new Error("falha de prova");`);
        await rota.fulfill({ response: resposta, body: comFalha });
      },
    );
    await reterScripts(page);
    await page.reload({ waitUntil: "commit" });
    await expect(escrito(page)).toBeAttached();

    expect(mexidas).toBe(1);
    await expect(escrito(page)).toBeHidden();
  });
}

test("sem JavaScript, fica coberta e diz o motivo", async ({ page, browser, baseURL }) => {
  await noPainel(page);
  const semJs = await browser.newContext({
    baseURL: baseURL as string,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const aba = await semJs.newPage();
  await aba.goto(ENDERECOS.painel);

  await expect(escrito(aba)).toBeHidden();
  // O localizador por texto do Playwright pula o que está em `noscript`.
  const motivo = aba.locator("noscript > p");
  await expect(motivo).toBeVisible();
  expect(await motivo.textContent()).toBe("O aplicativo precisa do JavaScript para abrir.");
  await semJs.close();
});

test("na abertura normal nada fica coberto em quadro nenhum", async ({ page }) => {
  await noPainel(page);
  await page.addInitScript(() => {
    const anotado = window as unknown as { quadros: number; cobertos: number };
    anotado.quadros = 0;
    anotado.cobertos = 0;
    const olhar = () => {
      const achado = document.querySelector("h3");
      if (achado) {
        anotado.quadros += 1;
        if (getComputedStyle(achado).visibility !== "visible") anotado.cobertos += 1;
      }
      requestAnimationFrame(olhar);
    };
    requestAnimationFrame(olhar);
  });
  // Só o HTML: o que descobre não pode esperar o resto do código.
  await reterScripts(page);
  await page.reload({ waitUntil: "commit" });
  await expect(titulo(page)).toBeVisible();
  await expect(conteudo(page)).not.toHaveAttribute("data-sessao-por-conferir");
  await page.waitForTimeout(300);

  const visto = await page.evaluate(() => {
    const { quadros, cobertos } = window as unknown as { quadros: number; cobertos: number };
    return { quadros, cobertos };
  });
  expect(visto.quadros).toBeGreaterThan(0);
  expect(visto.cobertos).toBe(0);
});
