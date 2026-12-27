import { expect, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";

test("autoriza só no primeiro uso e isola uma mensagem hostil sem rede", async ({ page }) => {
  const pedidos: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().includes("rastreador.invalid")) pedidos.push(pedido.url());
  });
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  await page.getByRole("button", { name: /Google · Conta 1/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  await detalhe.getByRole("button", { name: "Autorizar Gmail nesta conta" }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByLabel("Texto", { exact: true }).fill("Mensagem hostil");
  const pedido = page.waitForRequest(
    (r) =>
      r.url().includes("/api/v1/consultas/pesquisarGmail") &&
      (r.postData() ?? "").includes("Mensagem hostil"),
  );
  await page.getByRole("button", { name: "Pesquisar", exact: true }).click();
  expect((await pedido).method()).toBe("POST");
  await page.getByRole("button", { name: "Mensagem hostil sintética" }).click();
  const quadro = page.frameLocator('iframe[title="Conteúdo isolado da mensagem"]');
  await expect(quadro.locator("pre")).toContainText("Texto sintético");
  for (const elemento of ["script", "img", "svg", "form", "base"])
    await expect(quadro.locator(elemento)).toHaveCount(0);
  expect(pedidos).toEqual([]);
});
