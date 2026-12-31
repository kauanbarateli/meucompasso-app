import { expect, test } from "./casca.ts";

test("o endereço direto do Cofre fora da lista responde como página ausente", async ({
  app,
  casca,
  page,
}) => {
  test.skip(casca !== "next", "A recusa depende da sessão do servidor.");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await expect(page.getByRole("link", { name: "Cofre" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const ausente = await page.goto("/pagina-sintetica-ausente");
  const cofre = await page.goto("/cofre");
  expect(cofre?.status()).toBe(ausente?.status());
  await expect(page.getByRole("heading", { name: "Página não encontrada" })).toBeVisible();
});
