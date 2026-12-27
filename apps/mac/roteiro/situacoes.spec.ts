/** Uma tarefa que a web pôs em andamento aparece no Painel e na Lista do app, e fica. */
import { expect, test } from "@playwright/test";

const TITULO = "Revisar o contrato sintético";

test("tarefa em andamento vinda da web fica no Painel e na Lista depois de recarregar", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(
    (titulo) => window.memoria.tarefaDaWeb(titulo, "in_progress", "17:00"),
    TITULO,
  );
  const hoje = page.locator(".tarefas-de-hoje");
  const tituloNoPainel = hoje.getByText(TITULO, { exact: true });
  const tituloNaLista = page.locator("main").getByText(TITULO, { exact: true });

  await page.reload();
  await expect(tituloNoPainel).toBeVisible();
  await expect(hoje.getByText("17:00", { exact: true })).toBeVisible();

  await page.locator('nav a[href="/tarefas"]').first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  await expect(tituloNaLista).toBeVisible();
  await expect(page.getByText(/às 17:00/)).toBeVisible();

  await page.reload();
  await expect(tituloNaLista).toBeVisible();
  await expect(page.getByText(/às 17:00/)).toBeVisible();
});
