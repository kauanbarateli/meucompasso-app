import { expect, test } from "@playwright/test";

test("sem rede e sem fila, o Quadro explica por que não é possível mover", async ({ page }) => {
  await page.goto("/?cor6=lista&semFila=sim");
  await page.evaluate(() => window.cor6.prepararTarefa());
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.copia())))
    .toContain("Tarefa para editar");
  await page.evaluate(() => window.cor6.mudarRede(false));
  await expect(page.getByRole("button", { name: "Tarefa para editar", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  const cartao = page.locator("li.quadro-cartao").filter({ hasText: "Tarefa para editar" });
  const alca = cartao.getByRole("button", { name: "Mover Tarefa para editar" });
  await expect(alca).toBeDisabled();
  await expect(alca).toHaveAccessibleDescription("Conecte-se à internet para mover tarefas.");
  await expect(cartao.getByText("Conecte-se à internet para mover tarefas.")).toBeVisible();
  await expect(cartao.getByRole("button", { name: "Iniciar" })).toBeDisabled();
  await expect(
    cartao.getByRole("checkbox", { name: "Concluir Tarefa para editar" }),
  ).toBeDisabled();
  expect(await page.evaluate(() => window.cor6.fila())).toHaveLength(0);
});
