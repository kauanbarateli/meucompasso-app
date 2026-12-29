import { expect, test } from "./casca.ts";

for (const tema of ["light", "dark"] as const) {
  test.describe(`tema ${tema}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
    });
    for (const largura of [1440, 999]) {
      test(`disposição respeita coluna e ordem em ${largura}px`, async ({ page, casca }) => {
        test.skip(casca !== "memoria", "Blocos sintéticos existem na casca de prova.");
        await page.setViewportSize({ width: largura, height: 900 });
        await page.goto("/disposicao?blocosDeProva=1");
        const largo = await page.getByRole("heading", { name: "Bloco largo" }).boundingBox();
        const leitura = await page.getByRole("heading", { name: "Bloco leitura" }).boundingBox();
        const habitos = await page.getByRole("heading", { name: "Bloco hábitos" }).boundingBox();
        expect(largo && leitura && habitos).toBeTruthy();
        if (!largo || !leitura || !habitos) throw new Error("Blocos ausentes.");
        if (largura >= 1000) {
          // A Cápsula usa 96 px. As colunas mantêm largura, margem e intervalo.
          expect(largo.x).toBe(96 + 34);
          expect(largo.width).toBe(652);
          expect(leitura.x).toBe(96 + 34 + 652 + 18);
          expect(leitura.width).toBe(486);
        } else {
          expect(leitura.x).toBe(largo.x);
          expect(leitura.y).toBeGreaterThan(largo.y);
        }
        expect(habitos.y).toBeGreaterThan(leitura.y);
      });
    }

    test("coluna estreita sozinha começa na margem, sem buraco", async ({ page, casca }) => {
      test.skip(casca !== "memoria", "Blocos sintéticos existem na casca de prova.");
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/disposicao?blocosDeProva=1&estreitaSozinha=1");
      const bloco = page.getByRole("heading", { name: "Bloco leitura" });
      await expect(bloco).toBeVisible();
      const posicao = await bloco.boundingBox();
      expect(posicao?.x).toBe(96 + 34);
      expect(posicao?.width).toBe(486);
    });
  });
}
