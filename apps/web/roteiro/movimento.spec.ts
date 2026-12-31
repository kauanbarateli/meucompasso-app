import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const destino = (page: Page, href: string) => page.locator(`.menu a[href="${href}"]`).first();
async function observarTrocas(page: Page) {
  await page.evaluate(() => {
    const raiz = document.documentElement;
    const nav = document.querySelector(".navegador");
    const nomes: string[] = [];
    document.addEventListener("animationstart", (e) => {
      if (e.animationName.endsWith("-pagina")) nomes.push(e.animationName);
    });
    const observador = new MutationObserver(() => {
      if (raiz.hasAttribute("data-mc-troca")) nomes.push("troca");
    });
    observador.observe(raiz, { attributeFilter: ["data-mc-troca"] });
    Object.assign(window, {
      lerTrocas: () => ({ nomes, menu: nav === document.querySelector(".navegador") }),
    });
  });
}
async function lerTrocas(page: Page) {
  return page.evaluate(() =>
    (
      window as Window & typeof globalThis & { lerTrocas: () => { nomes: string[]; menu: boolean } }
    ).lerTrocas(),
  );
}

test("a troca mantém o menu e aceita o segundo destino durante a transição", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await app.abrir();
  await observarTrocas(page);
  await destino(page, "/tarefas").click();
  await expect(destino(page, "/tarefas")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("html[data-mc-troca]")).toHaveCount(0);
  const resultado = await lerTrocas(page);
  console.log(`MEDIDAS ${JSON.stringify(resultado)}`);
  expect(resultado.menu).toBe(true);
  if (await page.evaluate(() => typeof document.startViewTransition === "function")) {
    expect(resultado.nomes).toContain("troca");
    expect(resultado.nomes).toContain("entrar-pagina");
  }
  const pontos = await Promise.all(
    ["/agenda", "/projetos"].map(async (href) => {
      const r = await destino(page, href).boundingBox();
      if (!r) throw Error(href);
      return [r.x + r.width / 2, r.y + r.height / 2] as const;
    }),
  );
  for (const [x, y] of pontos) await page.mouse.click(x, y);
  await expect(destino(page, "/projetos")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("html[data-mc-troca]")).toHaveCount(0);
  await expect(page).toHaveURL(/\/projetos$/);
});

test("teclado, preferência do sistema e preferência do app trocam sem movimento", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await app.abrir();
  await observarTrocas(page);
  await destino(page, "/agenda").press("Enter");
  await expect(destino(page, "/agenda")).toHaveAttribute("aria-current", "page");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await destino(page, "/tarefas").click();
  await expect(destino(page, "/tarefas")).toHaveAttribute("aria-current", "page");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => document.documentElement.setAttribute("data-mc-reduzir-movimento", ""));
  await destino(page, "/projetos").click();
  await expect(destino(page, "/projetos")).toHaveAttribute("aria-current", "page");
  expect(await lerTrocas(page)).toEqual({ nomes: [], menu: true });
});

test("o atalho abre a janela sem escala e a preferência também impede o deslocamento dos cartões", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await app.abrir();
  const card = page.locator(".habitos-do-painel");
  const add = card.getByRole("button", { name: "Novo hábito" });
  const dialog = page.getByRole("dialog", { name: "Novo hábito" });
  await add.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS("animation-name", "none");
  await dialog.getByRole("textbox", { name: "Nome do hábito" }).click();
  await expect(dialog).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await expect(dialog).toHaveCSS("animation-name", "abrir-dialogo");
  const footer = dialog.locator(".dialogo-rodape button");
  await expect(footer).toHaveCount(2);
  const sizes = await footer.evaluateAll((buttons) =>
    buttons.map((b) => [b.clientHeight, getComputedStyle(b).borderRadius]),
  );
  expect(sizes[0]).toEqual(sizes[1]);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await card.hover();
  await expect(card).toHaveCSS("transform", "none");
  await add.click();
  await expect(dialog).toHaveCSS("transform", "none");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
});
