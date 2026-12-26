/**
 * O que os cenários de tarefas da web provam com a sessão da web, provado aqui com a cobertura
 * do Mac: a ponte recusa a sessão, e a tela fica coberta.
 */
import { expect, test } from "@playwright/test";

test("a resposta que chega com a tela coberta não faz o texto novo se perder", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => window.memoria.tarefaDeOntem("Título inicial"));
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Título inicial", exact: true }).click();
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await folha.getByLabel("Título", { exact: true }).fill("Título salvo");

  await page.evaluate(() => {
    window.memoria.segurar = true;
  });
  await folha.getByRole("button", { name: "Salvar", exact: true }).click();
  // Só se cobre depois de o envio ter passado pela ponte e estar preso no "serviço".
  await expect.poll(() => page.evaluate(() => window.memoria.segurar)).toBe(false);
  const aviso = page.getByText("A sessão acabou. Entre de novo para continuar.");
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toBeVisible();
  await page.evaluate(() => window.memoria.soltar());
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toHaveCount(0);

  await expect(folha.getByLabel("Título", { exact: true })).toHaveValue("Título salvo");
  const descricao = folha.getByLabel("Descrição");
  await descricao.fill("Texto novo por salvar");
  await page.goBack();
  await expect(folha.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await folha.getByRole("button", { name: "Continuar editando" }).click();
  await expect(descricao).toHaveValue("Texto novo por salvar");
});
