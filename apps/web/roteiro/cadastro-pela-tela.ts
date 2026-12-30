/** Criar a conta como a pessoa faz: nome, e-mail e aceite; depois a senha duas vezes. */
import type { Page } from "@playwright/test";

export async function preencherCadastro(
  page: Page,
  pessoa: { nome: string; email: string; senha: string },
) {
  // Quem já está no passo da senha volta ao primeiro.
  const revisar = page.getByRole("button", { name: "Revisar meu e-mail" });
  if (await revisar.isVisible()) await revisar.click();
  await page.getByLabel("Nome", { exact: true }).fill(pessoa.nome);
  await page.getByLabel("E-mail", { exact: true }).fill(pessoa.email);
  await page.getByRole("checkbox", { name: /li e aceito/i }).check();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await preencherSenha(page, pessoa.senha);
}

export async function preencherSenha(page: Page, senha: string) {
  await page.getByLabel("Senha", { exact: true }).fill(senha);
  await page.getByLabel("Confirme a senha", { exact: true }).fill(senha);
}

export const botaoDeCriar = (page: Page) =>
  page.getByRole("button", { name: "Criar conta e continuar" });
