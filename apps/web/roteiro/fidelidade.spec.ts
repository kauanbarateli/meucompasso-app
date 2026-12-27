import { lerProduto } from "@app/base/produto";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

async function aguardarTransicoes(page: Page) {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await Promise.all(
      document
        .getAnimations()
        .filter((animacao) => animacao instanceof CSSTransition)
        .map((animacao) => animacao.finished.catch(() => undefined)),
    );
  });
}

for (const largura of [320, 390, 1280, 1440, 1728]) {
  for (const tema of largura === 320 ? ["claro"] : ["claro", "grafite"]) {
    test(`captura painel e ajustes em ${largura} ${tema}`, async ({ page, app, casca }, info) => {
      test.skip(casca !== "memoria", "As capturas usam somente a conta sintética em memória.");
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      if (largura >= 720)
        await expect(page.getByRole("img", { name: lerProduto().nome, exact: true })).toBeVisible();
      await page.evaluate(
        (escolha) => document.documentElement.setAttribute("data-mc-theme", escolha),
        tema,
      );
      await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
      await aguardarTransicoes(page);
      await page.screenshot({ path: info.outputPath(`painel-${largura}-${tema}.png`) });
      await page.getByRole("link", { name: /minha conta/i }).click();
      await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
      await aguardarTransicoes(page);
      await page.screenshot({ path: info.outputPath(`ajustes-${largura}-${tema}.png`) });
    });
  }
}

for (const tema of ["claro", "grafite"]) {
  test(`captura aviso em 1000 ${tema}`, async ({ page, app, casca }, info) => {
    test.skip(casca !== "memoria", "A captura usa a casca em memória.");
    await page.setViewportSize({ width: 1000, height: 900 });
    await app.abrir();
    await page.evaluate(
      (escolha) => document.documentElement.setAttribute("data-mc-theme", escolha),
      tema,
    );
    await expect(
      page.getByRole("status").filter({ hasText: "Esta janela é estreita" }),
    ).toBeVisible();
    await aguardarTransicoes(page);
    await page.screenshot({ path: info.outputPath(`aviso-1000-${tema}.png`) });
  });
}
