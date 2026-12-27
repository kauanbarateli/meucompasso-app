// capturas: MC04-04
import { expect, test } from "./casca.ts";

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 1440] as const) {
    test(`Aparência · ${tema} · ${largura}`, async ({ page, app, casca }, info) => {
      test.skip(casca !== "memoria", "Captura usa a conta sintética em memória.");
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema });
      await app.abrir();
      await page.getByRole("link", { name: /Minha conta/ }).click();
      await expect(page.getByRole("heading", { name: "Aparência" })).toBeVisible();
      await page.getByRole("heading", { name: "Aparência" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`aparencia-${tema}-${largura}.png`) });
    });
  }
}
