// capturas: mc30-01m --project=next --project=memoria --project=safari
/** Fotos da marca para o responsável: quatro menus, entrada e documentos, nos dois temas. */
import { fileURLToPath } from "node:url";
import { lerProduto } from "@app/base/produto";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const PASTA = fileURLToPath(new URL("../../../test-results/fidelidade/MARCA/", import.meta.url));
const foto = async (page: Page, nome: string) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${PASTA}${test.info().project.name}/${nome}.png`,
    animations: "disabled",
  });
};
for (const [tema, sistema] of [["claro", "light"], ["escuro", "dark"]] as const) {
  test(`quatro menus ${tema}`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "Um cenário por tela.");
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: sistema, reducedMotion: "reduce" });
    await app.abrir();
    const aviso = page.getByRole("button", { name: "Dispensar aviso" });
    if (await aviso.isVisible()) await aviso.click();
    const menu = page.locator(".navegador");
    const ajustes = page.locator("#ajustes-menu");
    await page.getByRole("link", { name: /Minha conta/i }).click();
    for (const [codigo, nome] of [
      ["indice", "Índice"],
      ["veleiro", "Veleiro"],
      ["borda", "Borda"],
      ["capsula", "Cápsula"],
    ] as const) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await ajustes.getByRole("radio", { name: nome }).check();
      await expect(ajustes.locator("fieldset")).toHaveAttribute("aria-busy", "false");
      await expect(menu).toHaveAttribute("data-formato", codigo);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        const marca = menu.getByRole("img", { name: lerProduto().nome, exact: true });
        await marca.evaluate((img: HTMLImageElement) => img.decode());
        await foto(page, `menu-${codigo}-${tema}-${width}`);
        const abrir = page.getByRole("button", { name: "Abrir menu", exact: true });
        if (await abrir.isVisible()) {
          await abrir.press("Enter");
          await expect(menu.getByRole("textbox")).toBeFocused();
          await foto(page, `menu-${codigo}-${tema}-${width}-aberto`);
          await page.keyboard.press("Escape");
        }
      }
    }
  });
  test(`entrada e documentos ${tema}`, async ({ page, casca }) => {
    test.skip(casca !== "next", "São do site.");
    await page.emulateMedia({ colorScheme: sistema, reducedMotion: "reduce" });
    for (const rota of ["entrar", "criar-conta", "recuperar-senha", "privacidade", "termos"]) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.goto(`/${rota}`);
        await page.waitForLoadState("networkidle");
        await foto(page, `${rota}-${tema}-${width}`);
      }
    }
  });
}
test("os três ícones", async ({ page, casca }) => {
  test.skip(casca !== "next", "São do site.");
  await page.goto("/entrar");
  await page.setViewportSize({ width: 900, height: 420 });
  await page.evaluate(async () => {
    document.body.innerHTML = ["#ffffff", "#1b1c20"]
      .map(
        (cor) =>
          `<div style="background:${cor};display:flex;gap:24px;align-items:center;padding:24px;height:162px">${[
            ["/icone.svg", 128],
            ["/icone.svg", 32],
            ["/icone.svg", 16],
            ["/icone-atalho.png", 128],
            ["/icone.png", 128],
            ["/assinatura.svg", 188],
          ]
            .map(([src, w]) => `<img src="${src}" width="${w}" alt="">`)
            .join("")}</div>`,
      )
      .join("");
    await Promise.all([...document.images].map((i) => i.decode()));
  });
  await foto(page, "icones");
});
