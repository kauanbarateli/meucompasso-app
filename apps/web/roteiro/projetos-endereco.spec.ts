/**
 * O projeto aberto fica no endereço, pela lista, pelo Painel e pelo atalho de um registro,
 * inclusive quando o roteador da casca web reescreve a página. Recarregar abre o mesmo projeto.
 */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, notaSalva, test } from "./casca.ts";
import { atualizarRoteador } from "./roteador.ts";

const NOME = "Projeto sintético do endereço";
const noEndereco = (page: Page) => new URL(page.url()).searchParams.get("projeto");
const tituloDoProjeto = (page: Page) =>
  page.getByRole("heading", { level: 1, name: NOME, exact: true });

/** Cria o projeto pela tela, que fica aberta nele, e devolve o que foi para o endereço. */
async function criarProjeto(page: Page) {
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const janela = page.getByRole("dialog", { name: "Novo projeto" });
  await janela.getByLabel("Nome do projeto").fill(NOME);
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(tituloDoProjeto(page)).toBeVisible();
  const projeto = noEndereco(page);
  expect(projeto).toBeTruthy();
  return projeto;
}

test("o projeto aberto continua no endereço", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Quem reescreve o endereço é o roteador da casca web.");
  await app.abrir();
  const projeto = await criarProjeto(page);
  const titulo = tituloDoProjeto(page);
  const abrir = page.getByRole("button", { name: `Abrir projeto ${NOME}`, exact: true });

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

test("o atalho do projeto num registro mantém o endereço", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Quem reescreve o endereço é o roteador da casca web.");
  await app.abrir();
  const projeto = await criarProjeto(page);

  await page.goto(ENDERECOS.notas);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await page.keyboard.type("Nota sintética do projeto");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });
  const vinculos = page.getByRole("region", { name: "Projetos" });
  await vinculos.getByLabel("Vincular a um projeto").selectOption({ label: NOME });
  await vinculos.getByRole("button", { name: "Vincular", exact: true }).click();
  await vinculos.getByRole("link", { name: NOME, exact: true }).click();

  await expect(tituloDoProjeto(page)).toBeVisible();
  await atualizarRoteador(page);
  expect(noEndereco(page)).toBe(projeto);
});
