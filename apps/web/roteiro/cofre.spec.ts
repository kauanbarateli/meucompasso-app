import { expect, test } from "./casca.ts";

test("o endereço direto do Cofre fora da lista responde como página ausente", async ({
  app,
  casca,
  page,
}) => {
  test.skip(casca !== "next", "A recusa depende da sessão do servidor.");
  const perguntas: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().includes("situacaoDoCofre")) perguntas.push(pedido.url());
  });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await expect(page.getByRole("link", { name: "Cofre" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Sem o Cofre na conta, o site não pergunta por ele.
  expect(perguntas).toEqual([]);
  const ausente = await page.goto("/pagina-sintetica-ausente");
  const cofre = await page.goto("/cofre");
  expect(cofre?.status()).toBe(ausente?.status());
  await expect(page.getByRole("heading", { name: "Página não encontrada" })).toBeVisible();
});
