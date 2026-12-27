import { expect, type Page, test } from "@playwright/test";
import { auditarPagina } from "./auditoria";

const PAGINAS = [
  ["privacidade", "Política de privacidade"],
  ["termos", "Termos de uso"],
  ["contato", "Contato"],
] as const;
const CAPTURAS = "../../test-results/capturas-lg-03";

const semRolagemDeLado = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const [endereco, titulo] of PAGINAS) {
  test.describe(endereco, () => {
    test("abre sem conta e sem JavaScript", async ({ browser, baseURL }) => {
      const contexto = await browser.newContext({
        javaScriptEnabled: false,
        ...(baseURL && { baseURL }),
      });
      const page = await contexto.newPage();

      const resposta = await page.goto(`/${endereco}`);

      expect(resposta?.status()).toBe(200);
      expect(page.url()).toBe(`${baseURL}/${endereco}`);
      await expect(page.getByRole("heading", { level: 1, name: titulo })).toBeVisible();
      await expect(page.getByRole("main")).toContainText("ainda serão definidos");
      await expect(page.locator('a[href="/criar-conta"]')).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
      expect(await contexto.cookies()).toEqual([]);
      await contexto.close();
    });

    test("o teclado chega a todo link, na ordem da página", async ({ page }) => {
      await page.goto(`/${endereco}`);
      const links = await page.getByRole("link").all();
      expect(links.length).toBeGreaterThanOrEqual(3);
      for (const link of links) {
        await page.keyboard.press("Tab");
        await expect(link).toBeFocused();
      }
    });

    for (const tema of ["light", "dark"] as const) {
      for (const largura of [320, 1440]) {
        test(`${tema}, ${largura} de largura`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: tema });
          await page.setViewportSize({ width: largura, height: 800 });
          await page.goto(`/${endereco}`);

          expect(await semRolagemDeLado(page)).toBe(true);
          expect(await auditarPagina(page, "body")).toEqual([]);
          // A auditoria focou cada link: a foto é sem o anel.
          await page.evaluate(() => (document.activeElement as HTMLElement).blur());
          const nome = `${endereco}-${tema === "light" ? "claro" : "grafite"}-${largura}.png`;
          await page.screenshot({ path: `${CAPTURAS}/${nome}`, fullPage: true });
        });
      }
    }
  });
}

test("versão que não existe dá 404 sem repetir o endereço", async ({ request }) => {
  for (const caminho of ["privacidade/marca-sintetica", "termos/marca-sintetica.html"]) {
    const resposta = await request.get(`/${caminho}`);
    expect(resposta.status()).toBe(404);
    expect(await resposta.text()).not.toContain("marca-sintetica");
  }
});
