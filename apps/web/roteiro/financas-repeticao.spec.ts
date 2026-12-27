/** Conta que se repete e valor a receber pela tela (MC18-03). */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Precisa do serviço de verdade, que gera pela fila.");

const abrirFinancas = (page: Page) => page.locator('nav a[href="/financas"]').first().click();
async function criar(page: Page, opcao: string) {
  await page.locator("summary", { hasText: "Criar" }).click();
  await page.getByRole("button", { name: opcao }).click();
}

test("cria uma conta mensal, muda só um mês e a tela pergunta o alcance", async ({ page, app }) => {
  await app.abrir("America/Sao_Paulo");
  await abrirFinancas(page);
  await criar(page, "Conta a pagar");
  const nova = page.getByRole("dialog", { name: "Adicionar conta" });
  await nova.getByLabel("Nome da conta").fill("Internet");
  await nova.getByLabel("Valor em R$").fill("119,90");
  await nova.getByLabel("Vencimento").fill("2026-03-18");
  await nova.getByLabel("Repetição").selectOption("mensal");
  await nova.getByRole("button", { name: "Salvar conta" }).click();
  await expect(nova).toHaveCount(0);

  const doMes = page.getByRole("list", { name: "Contas de março" });
  await expect(doMes.getByRole("button", { name: /Internet/ })).toBeVisible();
  await page.getByRole("button", { name: "Mês seguinte" }).click();
  await page
    .getByRole("list", { name: "Contas de abril" })
    .getByRole("button", { name: /Internet/ })
    .click();

  const janela = page.getByRole("dialog");
  await expect(janela.getByText("Repete todo mês.")).toBeVisible();
  await janela.getByRole("button", { name: "Editar conta" }).click();
  await janela.getByLabel("Valor em R$").fill("129,90");
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(janela.getByText("Escolha a que se aplica.")).toBeVisible();
  await janela.getByLabel("Aplicar a mudança a").selectOption("uma");
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Contas de abril" })).toContainText("R$ 129,90");

  await page.getByRole("button", { name: "Mês seguinte" }).click();
  await expect(page.getByRole("list", { name: "Contas de maio" })).toContainText("R$ 119,90");
});

test("um valor a receber fica na previsão até ser recebido", async ({ page, app }) => {
  await app.abrir("America/Sao_Paulo");
  await abrirFinancas(page);
  await criar(page, "Valor a receber");
  const nova = page.getByRole("dialog", { name: "Adicionar valor a receber" });
  await nova.getByLabel("Nome do valor").fill("Trabalho");
  await nova.getByLabel("Valor em R$").fill("3.000");
  await nova.getByLabel("Previsto para").fill("2026-03-14");
  await nova.getByRole("button", { name: "Salvar valor" }).click();
  await expect(nova).toHaveCount(0);

  const aReceber = page.getByRole("list", { name: "A receber" });
  await aReceber.getByRole("button", { name: /Trabalho/ }).click();
  const janela = page.getByRole("dialog");
  await janela.getByRole("button", { name: "Registrar recebimento" }).click();
  await janela.getByRole("button", { name: "Confirmar recebimento" }).click();
  await expect(janela).toHaveCount(0);
  await expect(aReceber).toContainText("Recebido");
});
