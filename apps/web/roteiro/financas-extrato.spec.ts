/** Importar extrato: conferência sem escrita e confirmação indisponível. */
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A conferência precisa do serviço autenticado.");

test("mostra linhas válidas e erro, sem permitir confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n31/02/2026;Inválida;-2,00\n",
    ),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByText("Compra sintética")).toBeVisible();
  await expect(janela.getByText(/linha 3/i)).toBeVisible();
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();
});
