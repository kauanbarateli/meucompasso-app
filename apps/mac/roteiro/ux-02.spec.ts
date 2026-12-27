import { expect, test } from "@playwright/test";

test("sem internet o lote de tarefas entra na fila na ordem selecionada", async ({ page }) => {
  await page.goto("/?cor6=lista");
  await page.evaluate(() => {
    window.cor6.prepararTarefa();
    window.cor6.prepararTarefa();
  });
  const titulos = page.getByRole("button", { name: "Tarefa para editar", exact: true });
  await expect(titulos).toHaveCount(2);
  const ids = await titulos.evaluateAll((botoes) =>
    botoes.map((botao) => botao.getAttribute("data-tarefa")),
  );
  await page.evaluate(() => window.cor6.mudarRede(false));
  const caixas = page.getByLabel("Selecionar Tarefa para editar");
  await caixas.nth(0).click();
  await caixas.nth(1).click();
  await page.getByRole("button", { name: "Concluir selecionadas" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 tarefas concluídas" })).toBeVisible();
  await expect.poll(async () => (await page.evaluate(() => window.cor6.fila())).length).toBe(2);
  const fila = await page.evaluate(() => window.cor6.fila());
  expect(fila).toMatchObject([
    { pendencia: { comando: { command: "concluirTarefa", entity_id: ids[0] } } },
    { pendencia: { comando: { command: "concluirTarefa", entity_id: ids[1] } } },
  ]);
});
