// capturas: MC04-04
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 1440] as const) {
    test(`Aparência · ${tema} · ${largura}`, async ({ page, app, casca }) => {
      test.skip(
        process.env.CAPTURAS !== "1" || casca !== "memoria",
        "Captura usa a conta sintética em memória.",
      );
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema });
      await app.abrir();
      if (largura <= 1000)
        await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
      await page.getByRole("link", { name: /Minha conta/ }).click();
      await expect(page.getByRole("heading", { name: "Aparência" })).toBeVisible();
      await page.getByRole("heading", { name: "Aparência" }).scrollIntoViewIfNeeded();
      await capturarParaAprovacao(page, {
        ticket: "MC04-04",
        titulo: "Aparência",
        tela: "aparencia",
        estado: "ajustes",
        tema: tema === "dark" ? "grafite" : "claro",
        largura,
      });
    });
  }
}
