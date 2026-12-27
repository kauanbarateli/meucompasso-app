/** Janelas da casca não guardam o elemento de uma área que pode ser desmontada com segredo. */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

test.beforeEach(async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Exercita as janelas da casca web.");
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await page.evaluate(() => {
    const area = document.createElement("section");
    area.setAttribute("data-sem-retorno-de-foco", "");
    const botao = document.createElement("button");
    botao.id = "foco-reservado-sintetico";
    botao.textContent = "Item reservado sintético";
    area.append(botao);
    document.body.append(area);
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      document.documentElement.dataset.dialogoComFocoReservado = String(
        Boolean(document.activeElement?.closest("[data-sem-retorno-de-foco]")),
      );
      return original.call(this);
    };
  });
  await page.locator("#foco-reservado-sintetico").focus();
});

const origem = (page: Page) => page.locator("#foco-reservado-sintetico");
const semReferenciaNativa = (page: Page) =>
  expect(page.locator("html")).toHaveAttribute("data-dialogo-com-foco-reservado", "false");
const desmontar = (page: Page) =>
  page.evaluate(() => document.querySelector("[data-sem-retorno-de-foco]")?.remove());

const teclaDaBusca = async (page: Page) =>
  (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent))) ? "Meta+k" : "Control+k";

test("a busca pelo teclado devolve o foco ao botão Buscar após a área reservada sair", async ({
  page,
}) => {
  await page.keyboard.press(await teclaDaBusca(page));
  const janela = page.getByRole("dialog", { name: /^Buscar no / });
  await expect(janela).toBeVisible();
  await semReferenciaNativa(page);
  await desmontar(page);
  await page.keyboard.press("Escape");
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Buscar", exact: true })).toBeFocused();
});

test("a captura pelo atalho não conserva a origem reservada", async ({ page }) => {
  await page.keyboard.press("Alt+Shift+KeyC");
  const janela = page.getByRole("dialog", { name: "Capturar" });
  await expect(janela).toBeVisible();
  await semReferenciaNativa(page);
  await desmontar(page);
  await page.keyboard.press("Escape");
  await expect(janela).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => document.activeElement?.matches(".captura-flutuante, .busca-botao")),
    )
    .toBe(true);
});

for (const { nome, janela } of [
  { nome: /^Avisos(?:,|$)/, janela: "Central de avisos" },
  { nome: "Perguntar ao Timbro", janela: "Timbro" },
] as const) {
  test(`${janela} não conserva o foco anterior reservado`, async ({ page }) => {
    const botao = page.getByRole("button", { name: nome }).first();
    // O clique programático também representa plataformas que não focam o botão ao clicar.
    await botao.evaluate((elemento) => (elemento as HTMLButtonElement).click());
    const dialogo = page.getByRole("dialog", { name: janela });
    await expect(dialogo).toBeVisible();
    await semReferenciaNativa(page);
    await desmontar(page);
    await page.keyboard.press("Escape");
    await expect(dialogo).toHaveCount(0);
    await expect(botao).toBeFocused();
  });
}

test("abrir os atalhos pela busca não conserva a área reservada", async ({ page }) => {
  await page.keyboard.press(await teclaDaBusca(page));
  const janela = page.getByRole("dialog", { name: /^Buscar no / });
  await expect(janela).toBeVisible();
  await semReferenciaNativa(page);
  await page.getByRole("combobox", { name: "Buscar no aplicativo" }).fill("atalhos de teclado");
  await janela.getByRole("option", { name: /Ver os atalhos de teclado/ }).click();
  await expect(page).toHaveURL(/\/ajustes\/atalhos/);
  await expect(origem(page)).toHaveCount(1); // A origem sintética segue fora da árvore da tela.
});

test("fora da área reservada, a busca conserva o retorno ao controle original", async ({
  page,
}) => {
  await page.evaluate(() =>
    document
      .querySelector("[data-sem-retorno-de-foco]")
      ?.removeAttribute("data-sem-retorno-de-foco"),
  );
  await origem(page).focus();
  await page.keyboard.press(await teclaDaBusca(page));
  const janela = page.getByRole("dialog", { name: /^Buscar no / });
  await expect(janela).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janela).toHaveCount(0);
  await expect(origem(page)).toBeFocused();
});
