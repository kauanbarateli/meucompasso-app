/** Mede a assinatura no menu Índice aberto. A falha é de propósito: ela leva as medidas. */
import { expect, test } from "./casca.ts";

for (const formato of ["Índice", "Cápsula"]) {
  test(`medidas da assinatura em ${formato}`, async ({ page, app }) => {
    test.setTimeout(90_000);
    await app.abrir();
    await page.getByRole("link", { name: /Minha conta/i }).click();
    const ajustes = page.locator("#ajustes-menu");
    await ajustes.getByRole("radio", { name: formato }).check();
    await expect(ajustes.locator("fieldset")).toHaveAttribute("aria-busy", "false");
    const linhas: string[] = [];
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
      const botao = page.locator(".navegador-abrir").first();
      for (const estado of ["fechado", "aberto"]) {
        if (estado === "aberto" && (await page.locator(".navegador").getAttribute("data-completo")) !== "true") {
          await botao.press("Enter");
          await expect(page.locator(".navegador").getByRole("textbox")).toBeVisible();
        }
        await page.waitForTimeout(400);
        linhas.push(
          `${width} ${estado} ${await page.evaluate(() => {
            const img = document.querySelector<HTMLImageElement>(".navegador .menu-assinatura");
            if (!img) return "sem imagem";
            const r = (e: Element | null) => {
              const b = e?.getBoundingClientRect();
              return b ? `${b.x.toFixed(2)},${b.y.toFixed(2)} ${b.width.toFixed(2)}x${b.height.toFixed(2)}` : "-";
            };
            return `img ${r(img)} natural ${img.naturalWidth}x${img.naturalHeight} marca ${r(img.parentElement)} rola ${img.parentElement?.scrollTop} botao ${r(img.closest("button"))} menu ${r(document.querySelector("aside.menu"))} rolaMenu ${document.querySelector("aside.menu")?.scrollTop}`;
          })}`,
        );
      }
      await page.keyboard.press("Escape");
    }
    throw new Error(`DIAGNOSTICO ${linhas.join(" | ")}`);
  });
}
