import type { Page } from "@playwright/test";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";

const menu = (page: Page) => page.locator(".navegador");
const abrir = (page: Page) => page.getByRole("button", { name: "Abrir menu", exact: true });
test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");
let acesso: Acesso;
test.beforeEach(async ({ page }) => {
  acesso = await criarConta();
  await entrar(page, acesso);
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
});

test("rev N6 menu aberto antes de a página lenta chegar continua aberto", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(/_rsc=/, async (rota) => {
    await new Promise((r) => setTimeout(r, 2500));
    await rota.continue().catch(() => undefined);
  });
  await page.goto("/ajustes");
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
  await page.locator("#menu-destinos").getByRole("link", { name: "Tarefas", exact: true }).click();
  const antes = new URL(page.url()).pathname;
  await abrir(page).click();
  await expect(menu(page)).toHaveAttribute("data-completo", "true");
  await expect(page).toHaveURL(/tarefas$/);
  await page.waitForTimeout(500);
  await expect(menu(page), `endereço ao abrir: ${antes}`).toHaveAttribute("data-completo", "true", {
    timeout: 500,
  });
});
