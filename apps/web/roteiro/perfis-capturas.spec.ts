// capturas: MC04-01
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "./casca.ts";

const pasta = resolve(import.meta.dirname, "../../../test-results/fidelidade/MC04-01");

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 1440] as const) {
    test(`Perfis do Painel ${tema} ${largura}`, async ({ page, app, casca }) => {
      test.skip(casca !== "memoria" || process.env.CAPTURAS !== "1", "Capturas sob pedido.");
      await mkdir(pasta, { recursive: true });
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
      await page.screenshot({ path: join(pasta, `perfis-edicao-${tema}-${largura}.png`) });
      await page
        .getByRole("dialog", { name: "Personalizar painel" })
        .getByRole("button", { name: "Fechar" })
        .click();
      await page.getByRole("button", { name: /Escolher perfil/ }).click();
      await expect(page.getByRole("dialog", { name: "Perfis do painel" })).toBeVisible();
      await page.screenshot({ path: join(pasta, `perfis-escolha-${tema}-${largura}.png`) });
      for (const perfil of ["Visão geral", "Trabalho", "Faculdade"]) {
        await page
          .getByRole("dialog", { name: "Perfis do painel" })
          .getByRole("button", { name: new RegExp(perfil) })
          .click();
        await expect(
          page.getByRole("button", { name: `Escolher perfil: ${perfil}` }),
        ).toBeVisible();
        await page.screenshot({
          path: join(pasta, `perfil-${perfil.replaceAll(" ", "-")}-${tema}-${largura}.png`),
        });
        if (perfil !== "Faculdade")
          await page.getByRole("button", { name: /Escolher perfil/ }).click();
      }
    });
  }
}
