/**
 * O projeto aberto fica no endereço, pela lista e pelo Painel, inclusive quando o roteador da casca
 * web reescreve a página. Recarregar abre o mesmo projeto.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { atualizarRoteador } from "./roteador.ts";

const NOME = "Projeto sintético do endereço";
const noEndereco = (page: Page) => new URL(page.url()).searchParams.get("projeto");

test("o projeto aberto continua no endereço", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Quem reescreve o endereço é o roteador da casca web.");
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const janela = page.getByRole("dialog", { name: "Novo projeto" });
  await janela.getByLabel("Nome do projeto").fill(NOME);
  await janela.getByRole("button", { name: "Salvar" }).click();
  const titulo = page.getByRole("heading", { level: 1, name: NOME, exact: true });
  const abrir = page.getByRole("button", { name: `Abrir projeto ${NOME}`, exact: true });
  await expect(titulo).toBeVisible();
  const projeto = noEndereco(page);
  expect(projeto).toBeTruthy();

  await page.getByRole("button", { name: "Todos os projetos" }).click();
  await abrir.click();
  await expect(titulo).toBeVisible();
  await atualizarRoteador(page);
  expect(noEndereco(page)).toBe(projeto);

  await page.goBack();
  await expect(abrir).toBeVisible();
  await expect.poll(() => noEndereco(page)).toBeNull();

  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await abrir.click();
  await expect(titulo).toBeVisible();
  await atualizarRoteador(page);
  expect(noEndereco(page)).toBe(projeto);

  await page.reload();
  await expect(titulo).toBeVisible();
});
