import { fileURLToPath } from "node:url";
import { expect, test } from "./casca.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));

test("a pasta abre e fecha pelo teclado e permite escolher e remover a capa", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O projeto e a guarda são da casca web.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  const pasta = page.getByRole("button", { name: /Pasta Projeto sintético/ });
  await pasta.focus();
  await page.keyboard.press("Enter");
  await expect(pasta).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Abrir projeto Projeto sintético" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pasta).toHaveAttribute("aria-expanded", "false");
  await expect(pasta).toBeFocused();
  // O Espaço marca o cartão, como em toda lista com seleção (UX-02): quem abre é o Enter.
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await page.getByRole("button", { name: "Escolher capa" }).click();
  const recorte = page.getByRole("dialog", { name: "Capa do projeto" });
  await recorte.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(imagem);
  await expect(recorte.getByRole("img", { name: "Prévia do recorte" })).toBeVisible();
  await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(recorte).toBeHidden();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
  await page.getByRole("button", { name: "Remover capa" }).click();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveCount(0);
});
