import { expect, test } from "./casca.ts";

test("edita o perfil e só mostra no Painel atalhos HTTPS configurados", async ({ app, page }) => {
  await app.abrir();
  await expect(page.getByRole("navigation", { name: "Atalhos pessoais" })).toHaveCount(0);
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const perfil = page.getByRole("dialog", { name: "Editar perfil" });
  await perfil.getByLabel("Nome de exibição").fill("Lia Sintética");
  await perfil.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(perfil).toBeHidden();
  await expect(page.getByRole("link", { name: /Lia Sintética — Minha conta/ })).toBeVisible();

  await page.getByRole("button", { name: "Portfólio", exact: true }).click();
  const dialogo = page.getByRole("dialog", { name: "Portfólio" });
  await dialogo.getByLabel("Endereço do link").fill("javascript:alert(1)");
  await dialogo.getByRole("button", { name: "Guardar link" }).click();
  await expect(dialogo.getByText(/endereço HTTPS válido/)).toBeVisible();
  await dialogo.getByLabel("Endereço do link").fill("exemplo.invalid/portfolio");
  await expect(dialogo.getByText("Será salvo: https://exemplo.invalid/portfolio")).toBeVisible();
  await dialogo.getByRole("button", { name: "Guardar link" }).click();
  await expect(dialogo).toBeHidden();
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const rodape = page.getByRole("navigation", { name: "Atalhos pessoais" });
  const link = rodape.getByRole("link", { name: "Portfólio" });
  await expect(link).toHaveAttribute("href", "https://exemplo.invalid/portfolio");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByRole("heading", { name: /Lia/ })).toBeVisible();
});
