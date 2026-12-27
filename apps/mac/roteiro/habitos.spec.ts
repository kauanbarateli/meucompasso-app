/** Hábitos na casca do Mac: a marca passa pela ponte e fica, e a falta de internet é dita. */
import { expect, type Page, test } from "@playwright/test";

const abrirHabitos = (page: Page) => page.locator('nav a[href="/habitos"]').first().click();

/** O navegador perguntaria antes de recarregar: há marca sem confirmação. */
const sairAvisa = (page: Page) =>
  page.evaluate(() => {
    const saida = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(saida);
    return saida.defaultPrevented;
  });

test("marca o dia de hoje em Hábitos e a marca fica depois de recarregar", async ({ page }) => {
  await page.goto("/");
  await abrirHabitos(page);
  await page.getByRole("button", { name: "Novo hábito" }).first().click();
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  await janela.getByLabel("Nome do hábito").fill("Caminhar");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);

  const hoje = page
    .locator("section", { has: page.getByRole("heading", { name: "Rotina da semana" }) })
    .getByRole("button", { name: /^Caminhar, .*, hoje$/ });
  await hoje.click();
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => sairAvisa(page)).toBe(false);

  await page.reload();
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
});

test("sem internet, Hábitos diz isso e carrega quando ela volta", async ({ page }) => {
  // Entra por Tarefas, para Hábitos nunca ter sido lido.
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
  });
  await abrirHabitos(page);
  await expect(page.getByText("Não foi possível carregar os hábitos.")).toBeVisible();
  const volta = page.getByText("O que depende do serviço volta quando a conexão voltar.");
  await expect(volta).toBeVisible();
  // Quando a casca passa a falar da cópia das tarefas, a frase continua lá.
  await expect(page.getByText("Disponível sem internet")).toBeVisible();
  await expect(volta).toBeVisible();

  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhum hábito ainda")).toBeVisible();
});
