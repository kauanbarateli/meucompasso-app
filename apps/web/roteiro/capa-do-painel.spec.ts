import { fileURLToPath } from "node:url";
import { expect, test } from "./casca.ts";
import { observarCapa } from "./diagnostico-da-capa.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));
const pequena = fileURLToPath(new URL("../tests/fixtures/imagem-valida.png", import.meta.url));

test("escolhe a capa pelo teclado, cancela e restaura a paisagem", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova usa a guarda privada de arquivos da casca web.");
  const diagnosticar = observarCapa(page);
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/ }).click();
  const ajustes = page.locator("section.conta-aparencia");
  await ajustes.getByRole("button", { name: "Escolher imagem do Painel" }).click();
  const janela = page.getByRole("dialog", { name: "Imagem do Painel" });
  await janela.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(pequena);
  await expect(janela.getByRole("alert")).toContainText("pelo menos 1.224 px de largura");
  await janela.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(imagem);
  const previa = janela.getByRole("slider", { name: "Foco da imagem" });
  await expect(previa).toBeVisible();
  await previa.focus();
  await page.keyboard.press("ArrowRight");
  await expect(previa).toHaveAttribute("aria-valuetext", /51%/);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toBeHidden();
  await ajustes.getByRole("button", { name: "Escolher imagem do Painel" }).click();
  await janela.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(imagem);
  await janela.getByRole("button", { name: "Aplicar imagem" }).click();
  await diagnosticar(janela, ["imagem-larga.png", "imagem-valida.png"]);
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(page.locator(".painel-cabecalho img")).toHaveAttribute("src", /^data:image\//);
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await ajustes.getByRole("button", { name: "Restaurar paisagem original" }).click();
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(page.locator(".painel-cabecalho img")).not.toHaveAttribute("src", /^data:image\//);
});
