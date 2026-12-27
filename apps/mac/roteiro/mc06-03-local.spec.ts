import { expect, test } from "@playwright/test";

async function abrirSemRede(page: import("@playwright/test").Page) {
  await page.goto("/?cor6=lista");
  await page.evaluate(() => window.cor6.prepararTarefa());
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.copia())))
    .toContain("Tarefa para editar");
  await page.evaluate(() => window.cor6.mudarRede(false));
  await expect(page.getByRole("button", { name: "Tarefa para editar", exact: true })).toBeVisible();
}

test("edita a tarefa na folha sem rede", async ({ page }) => {
  await abrirSemRede(page);
  await page.getByRole("button", { name: "Tarefa para editar", exact: true }).click();
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await folha.getByLabel("Título", { exact: true }).fill("Editada sem rede");
  await folha.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editada sem rede", exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.fila())))
    .toContain("Editada sem rede");
});

test("exclui e desfaz a tarefa sem rede", async ({ page }) => {
  await abrirSemRede(page);
  await page.getByRole("button", { name: "Tarefa para editar", exact: true }).click();
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await folha.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
  await folha.getByRole("button", { name: "Confirmar exclusão" }).click();
  await expect(page.getByRole("button", { name: "Tarefa para editar", exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByRole("button", { name: "Tarefa para editar", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.cor6.fila())).toHaveLength(0);
});

test("muda a situação da tarefa sem rede", async ({ page }) => {
  await abrirSemRede(page);
  await page
    .getByRole("combobox", { name: "Ações de Tarefa para editar" })
    .selectOption({ label: "Concluir" });
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.fila())))
    .toContain("concluirTarefa");
  await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
});

test("move o cartão pelo teclado e mantém o pedido na fila sem rede", async ({ page }) => {
  await abrirSemRede(page);
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  await page.getByRole("button", { name: "Mover Tarefa para editar", exact: true }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(
    page
      .getByRole("region", { name: "Em andamento", exact: true })
      .getByRole("button", { name: "Tarefa para editar", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.fila())))
    .toContain("moverTarefa");
});

test("cria pela lista sem rede", async ({ page }) => {
  await abrirSemRede(page);
  await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Nova sem rede");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
    "Nova sem rede",
  );
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.fila())))
    .toContain("Nova sem rede");
});

test("uma alteração nova na fila retira a confirmação antiga da lista", async ({ page }) => {
  await page.goto("/?cor6=lista");
  await page.evaluate(() => window.cor6.prepararTarefa());
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.copia())))
    .toContain("Tarefa para editar");
  await expect(page.getByRole("button", { name: "Tarefa para editar", exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.cor6.falhas.push("sem_resposta");
    window.cor6.falharGravacao = true;
  });
  await page
    .getByRole("combobox", { name: "Ações de Tarefa para editar" })
    .selectOption({ label: "Iniciar" });
  await expect(page.getByRole("button", { name: "Confirmar alteração anterior" })).toBeVisible();
  await page.evaluate(() => window.cor6.mudarRede(false));
  await expect(page.locator('[data-rede-do-ensaio="offline"]')).toBeVisible();
  await page
    .getByRole("combobox", { name: "Ações de Tarefa para editar" })
    .selectOption({ label: "Concluir" });
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.mudancasDoMotor)))
    .toContain("concluirTarefa");
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.cor6.fila())))
    .toContain("concluirTarefa");
  await expect(page.getByRole("button", { name: "Confirmar alteração anterior" })).toHaveCount(0);
  expect(await page.evaluate(() => window.cor6.envios.map(({ command }) => command))).toEqual([
    "iniciarTarefa",
  ]);
});
