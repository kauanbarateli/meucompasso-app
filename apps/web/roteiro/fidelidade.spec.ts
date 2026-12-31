import { lerProduto } from "@app/base/produto";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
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
  for (const tema of ["claro", "grafite"] as const) {
    test(`captura painel e ajustes em ${largura} ${tema}`, async ({ page, app, casca }) => {
      test.skip(
        process.env.CAPTURAS !== "1" || casca !== "memoria",
        "As capturas usam somente a conta sintética em memória.",
      );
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
      await capturarParaAprovacao(page, {
        ticket: "MC04-01",
        titulo: "Painel",
        tela: "painel",
        estado: "normal",
        tema,
        largura,
      });
      await page.getByRole("link", { name: /minha conta/i }).click();
      await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
      await aguardarTransicoes(page);
      await capturarParaAprovacao(page, {
        ticket: "MC04-01",
        titulo: "Ajustes",
        tela: "ajustes",
        estado: "normal",
        tema,
        largura,
      });
    });
  }
}

for (const tema of ["claro", "grafite"] as const) {
  test(`captura aviso em 1000 ${tema}`, async ({ page, app, casca }) => {
    test.skip(
      process.env.CAPTURAS !== "1" || casca !== "memoria",
      "A captura usa a casca em memória.",
    );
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
    await capturarParaAprovacao(page, {
      ticket: "MC04-01",
      titulo: "Painel",
      tela: "painel",
      estado: "janela-estreita",
      tema,
      largura: 1000,
    });
  });
}
