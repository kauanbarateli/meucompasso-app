import { expect, test } from "@playwright/test";

test("a casca abre a gestão e lembra o perfil escolhido", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
});
