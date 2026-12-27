/** Finanças e Avisos na casca do Mac: leem pela ponte, e a falta de internet é dita. */
import { expect, type Page, test } from "@playwright/test";

const abrirFinancas = (page: Page) => page.locator('nav a[href="/financas"]').first().click();
const semInternet = (page: Page, sem: boolean) =>
  page.evaluate((valor) => {
    window.ponteSimulada.semInternet = valor;
  }, sem);

test("Finanças e a Central de avisos abrem pela ponte", async ({ page }) => {
  await page.goto("/");
  await abrirFinancas(page);
  await expect(page.getByRole("heading", { level: 1, name: "Finanças" })).toBeVisible();
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();

  await page.locator('nav a[href="/"]').first().click();
  await page.getByRole("button", { name: "Avisos", exact: true }).click();
  const central = page.getByRole("dialog");
  await expect(central).toBeVisible();
  await expect(central.getByText("Os avisos precisam de internet.")).toHaveCount(0);
});

test("sem internet, Finanças e Avisos dizem isso e Finanças carrega quando ela volta", async ({
  page,
}) => {
  // Entra por Tarefas, para nada disto ter sido lido.
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  await page.getByRole("button", { name: "Avisos", exact: true }).click();
  const central = page.getByRole("dialog", { name: "Central de avisos" });
  await expect(central.getByRole("button", { name: "Próximos" })).toBeVisible();
  await central.getByRole("button", { name: "Fechar" }).click();
  await expect(central).toBeHidden();
  await semInternet(page, true);
  await abrirFinancas(page);
  await expect(page.getByText("Finanças precisa de internet.")).toBeVisible();

  await semInternet(page, false);
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();

  await semInternet(page, true);
  await page.locator('nav a[href="/"]').first().click();
  await page.getByRole("button", { name: "Avisos", exact: true }).click();
  await expect(central.getByText("Os avisos precisam de internet.")).toBeVisible();
  await semInternet(page, false);
  await central.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(central.getByRole("button", { name: "Próximos" })).toBeVisible();
});

test("a janela de Finanças conserva a edição ao cancelar o descarte no Mac", async ({ page }) => {
  await page.goto("/");
  await abrirFinancas(page);
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByLabel("Nome da conta bancária").fill("Conta sintética");
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Nome da conta bancária")).toHaveValue("Conta sintética");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toHaveCount(0);
});
