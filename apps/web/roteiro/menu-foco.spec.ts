/** Revisão: a seta apertada logo depois de abrir o menu não pode perder o foco para o filtro. */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const menu = (page: Page) => page.locator(".navegador");

for (const atraso of [0, 300]) {
  test(`a seta depois de abrir o menu mantém o foco · quadro ${atraso} ms`, async ({ page, app }) => {
    if (atraso)
      await page.addInitScript((ms) => {
        const original = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (f) => original(() => setTimeout(() => f(performance.now()), ms));
      }, atraso);
    await app.abrir();
    await page.locator(".navegador-abrir").click();
    await menu(page).getByRole("textbox").fill("habitos");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(800);
    const foco = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    console.log(JSON.stringify({ projeto: test.info().project.name, atraso, foco }));
    await expect(menu(page).getByRole("link", { name: "Hábitos" })).toBeFocused();
  });

  test(`Enter abre o menu e a seta seguinte fica no destino · quadro ${atraso} ms`, async ({ page, app }) => {
    if (atraso)
      await page.addInitScript((ms) => {
        const original = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (f) => original(() => setTimeout(() => f(performance.now()), ms));
      }, atraso);
    await app.abrir();
    await page.locator(".navegador-abrir").press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(800);
    await expect(menu(page).getByRole("navigation").getByRole("link").first()).toBeFocused();
  });
}
