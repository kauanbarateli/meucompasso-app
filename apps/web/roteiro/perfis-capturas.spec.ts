// capturas: MC04-01
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 1440] as const) {
    test(`Perfis do Painel ${tema} ${largura}`, async ({ page, app, casca }) => {
      test.skip(casca !== "memoria" || process.env.CAPTURAS !== "1", "Capturas sob pedido.");
      await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema });
      await app.abrir();
      await page.getByRole("button", { name: "Personalizar painel" }).click();
      const gestao = page.getByRole("dialog", { name: "Personalizar painel" });
      await gestao.getByRole("button", { name: "Novo perfil" }).click();
      await gestao.getByRole("button", { name: "Trabalho", exact: true }).click();
      await gestao.getByRole("button", { name: "Fechar" }).click();
      await page.getByRole("button", { name: "Personalizar painel" }).click();
      await page
        .getByRole("dialog", { name: "Personalizar painel" })
        .getByRole("button", { name: "Novo perfil" })
        .click();
      await page
        .getByRole("dialog", { name: "Personalizar painel" })
        .getByRole("button", { name: "Faculdade", exact: true })
        .click();
      await expect(page.getByRole("dialog", { name: "Personalizar painel" })).toBeVisible();
      await capturarParaAprovacao(page, {
        ticket: "MC04-01",
        titulo: "Perfis do Painel",
        tela: "perfis",
        estado: "edicao",
        tema: tema === "dark" ? "grafite" : "claro",
        largura,
      });
      await page
        .getByRole("dialog", { name: "Personalizar painel" })
        .getByRole("button", { name: "Fechar" })
        .click();
      await page.getByRole("button", { name: /Escolher perfil/ }).click();
      await expect(page.getByRole("dialog", { name: "Perfis do painel" })).toBeVisible();
      await capturarParaAprovacao(page, {
        ticket: "MC04-01",
        titulo: "Perfis do Painel",
        tela: "perfis",
        estado: "escolha",
        tema: tema === "dark" ? "grafite" : "claro",
        largura,
      });
      for (const perfil of ["Visão geral", "Trabalho", "Faculdade"]) {
        await page
          .getByRole("dialog", { name: "Perfis do painel" })
          .getByRole("button", { name: new RegExp(perfil) })
          .click();
        await expect(
          page.getByRole("button", { name: `Escolher perfil: ${perfil}` }),
        ).toBeVisible();
        await capturarParaAprovacao(page, {
          ticket: "MC04-01",
          titulo: "Perfis do Painel",
          tela: "perfil",
          estado: perfil,
          tema: tema === "dark" ? "grafite" : "claro",
          largura,
        });
        if (perfil !== "Faculdade")
          await page.getByRole("button", { name: /Escolher perfil/ }).click();
      }
    });
  }
}
