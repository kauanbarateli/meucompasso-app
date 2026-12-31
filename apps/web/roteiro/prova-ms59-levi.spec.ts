import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Só a casca publicada.");

const pronta = (page: Page) =>
  page.evaluate(() => {
    const alvo = document.querySelector('nav a[href="/tarefas"]');
    return alvo !== null && Object.keys(alvo).some((chave) => chave.startsWith("__reactProps"));
  });
const simular = (page: Page) =>
  page.evaluate(() => {
    history.pushState(null, "", "/ajustes");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
const abriu = (page: Page) =>
  page
    .locator(".ajustes")
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);

for (const caso of ["logo", "pronta", "clique"] as const)
  test(`prova levi troca de tela ${caso}`, async ({ page, app }) => {
    await page.clock.setFixedTime(new Date());
    await app.abrir();
    if (caso !== "logo") await expect.poll(() => pronta(page)).toBe(true);
    const antes = await pronta(page);
    if (caso === "clique") await page.locator('a[href="/ajustes"]').first().click();
    else await simular(page);
    const foi = await abriu(page);
    const endereco = new URL(page.url()).pathname;
    let segunda: boolean | null = null;
    if (!foi) {
      await simular(page);
      segunda = await abriu(page);
    }
    console.log(JSON.stringify({ caso, antes, foi, endereco, segunda }));
  });

test("prova levi rodape da entrada", async ({ page }) => {
  for (const rota of ["/entrar", "/criar-conta"])
    for (const [width, height] of [
      [900, 600],
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(rota);
      await page.evaluate(() => document.fonts.ready);
      const medida = await page.evaluate(() => {
        const nav = document.querySelector(".entrada-rodape nav");
        const caixa = nav?.getBoundingClientRect();
        const rolagens = [...document.querySelectorAll("*")]
          .filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY))
          .map((e) => [e.className || e.tagName, e.scrollHeight - e.clientHeight]);
        return {
          altura: caixa?.height ?? null,
          topo: caixa?.top ?? null,
          minimo: nav ? getComputedStyle(nav).minHeight : null,
          pagina: document.documentElement.scrollHeight - innerHeight,
          largo: document.documentElement.scrollWidth - innerWidth,
          rolagens,
        };
      });
      console.log(JSON.stringify({ rota, width, ...medida }));
    }
});
