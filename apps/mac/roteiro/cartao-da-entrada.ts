import { lerProduto } from "@app/base/produto";
import { expect, type Page } from "@playwright/test";
import { capturarParaAprovacao } from "../../web/roteiro/capturas.ts";

export const MINIMA = { width: 900, height: 600 };
const PADRAO = { width: 1280, height: 848 };
const BAIXA = { width: 1280, height: 450 };

export const nadaRolaDeLado = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

/** A gravura troca com o tema. Uma única assinatura fica visível, dentro do cartão. */
export async function conferirDesenho(page: Page, estado: string) {
  const cartao = page.locator(".moldura-principal");
  const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
  await expect(page.locator(".moldura-painel")).toBeHidden();
  await expect(page.locator(".moldura-alto img")).toBeVisible();
  await expect(marca).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({ colorScheme: tema === "claro" ? "light" : "dark" });
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    const mar = cartao.locator(tema === "claro" ? ".moldura-dia" : ".moldura-noite");
    await expect(mar).toBeVisible();
    await expect(cartao.locator(".moldura-gravura img:visible")).toHaveCount(1);
    await page.evaluate(async () => {
      window.scrollTo(0, 0);
      await Promise.all(
        [...document.querySelectorAll<HTMLImageElement>(".moldura-principal img")]
          .filter((img) => img.getClientRects().length)
          .map((img) => img.decode()),
      );
    });
    await expect(marca).toHaveCSS("filter", "none");
    for (const janela of [BAIXA, MINIMA, PADRAO]) {
      await page.setViewportSize(janela);
      await nadaRolaDeLado(page);
      const caixa = await cartao.boundingBox();
      expect(caixa?.width).toBe(468);
      expect(Math.abs((caixa?.x ?? 0) * 2 + 468 - janela.width)).toBeLessThan(2);
      expect(
        await page.locator(".moldura-coluna").evaluate((el) => el.scrollHeight <= el.clientHeight),
      ).toBe(true);
      // As etapas do perfil têm formulários longos por natureza.
      if (janela === PADRAO && !(await cartao.locator(".moldura-progresso").count())) {
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
          estado,
        ).toBeLessThanOrEqual(janela.height);
      }
      // Em janela baixa o documento rola até a última ação e volta à gravura.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(
        page.locator(".moldura :is(a, button, .moldura-explicacao):visible").last(),
      ).toBeInViewport({ ratio: 0.99 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(mar).toBeInViewport({ ratio: 0.99 });
      if (janela !== BAIXA) {
        const captura = {
          ticket: "ENTRADA-APP",
          titulo: "Entrada do app",
          tela: "Entrada do Mac",
          estado,
          tema,
          largura: janela.width,
        };
        await capturarParaAprovacao(page, captura, { fullPage: true });
        if (
          janela === MINIMA &&
          (await page.evaluate(() => document.documentElement.scrollHeight > innerHeight))
        ) {
          await capturarParaAprovacao(page, { ...captura, estado: `${estado} janela` });
        }
      }
    }
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-mc-theme"));
  await page.emulateMedia({ colorScheme: null });
}
