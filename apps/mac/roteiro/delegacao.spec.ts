import { expect, test } from "@playwright/test";

test("o histórico da delegação mostra apenas o permitido no Mac", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const projeto = {
      id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",
      version: 1,
      nome: "Projeto sintético",
      arquivado: false,
      capa_id: null,
      capa_pendente_id: null,
      folhas: [],
      progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
      proxima: null,
    };
    window.memoria.projetosDeProva = { hoje: "2026-03-16", projetos: [projeto], entregas: [] };
    window.memoria.projetoDeProva = {
      hoje: "2026-03-16",
      projeto: { ...projeto, inicio: "2026-03-16" },
      tarefas: [],
      semProjeto: [],
    };
    window.memoria.delegacoesDeProva = {
      continuar: null,
      itens: [
        {
          id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0d02",
          dia: "2026-03-16",
          pessoas: ["Pessoa sintética"],
          url: "https://app.clickup.com/t/tarefa-sintetica",
        },
      ],
    };
  });
  await page.locator('nav a[href="/projetos"]').first().click();
  await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await expect(page.getByText(/Delegada em/)).toContainText("Pessoa sintética");
  await expect(page.getByRole("link", { name: "Abrir no ClickUp" })).toBeVisible();
  await page.evaluate(() => {
    window.memoria.delegacoesDeProva = {
      continuar: null,
      itens: [
        {
          id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0d02",
          dia: "2026-03-16",
          pessoas: null,
          url: null,
        },
      ],
    };
  });
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await expect(page.getByText(/Delegada em/)).toBeVisible();
  await expect(page.getByText("Pessoa sintética")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Abrir no ClickUp" })).toHaveCount(0);
});
