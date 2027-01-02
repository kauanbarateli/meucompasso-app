import { fileURLToPath } from "node:url";
import { expect, test } from "./casca.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-valida.png", import.meta.url));

test("a prévia da foto conserva zoom, foco pelo teclado e cancelamento", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A casca web oferece a seleção de foto.");
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const janela = page.getByRole("dialog", { name: "Editar perfil" });
  await janela.getByRole("button", { name: "Alterar foto" }).click();
  await janela.getByLabel("Escolher uma imagem JPEG ou PNG").setInputFiles(imagem);
  const previa = janela.getByLabel("Prévia circular do recorte. Use as setas para posicionar.");
  await expect(previa).toBeVisible();
  await janela.getByRole("button", { name: "Aproximar" }).click();
  await expect(janela.getByText("125%")).toBeVisible();
  await previa.focus();
  await page.keyboard.press("ArrowRight");
  await expect(previa).toBeFocused();
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela.getByRole("button", { name: "Alterar foto" })).toBeVisible();
});
