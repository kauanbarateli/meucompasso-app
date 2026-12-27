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
  const mensagem = page.getByRole("region", { name: "Mensagem" });
  await expect(mensagem.locator("pre")).toContainText("Texto sintético");
  for (const elemento of ["iframe", "script", "img", "svg", "form", "base"])
    await expect(mensagem.locator(elemento)).toHaveCount(0);
  expect(pedidos).toEqual([]);
});

test("rascunho, autorização separada e revisão antes do envio sintético", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
  await page.getByLabel("Para, separados por vírgula").fill("destino@exemplo.invalid");
  await page.getByLabel("Assunto").fill("Assunto sintético");
  await page.getByLabel("Mensagem", { exact: true }).fill("Texto confirmado");
  await page.getByRole("button", { name: "Salvar e autorizar envio" }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
  await page.getByRole("button", { name: "Assunto sintético" }).click();
  await page.getByRole("button", { name: "Revisar envio" }).click();
  await expect(page.getByText("Texto confirmado", { exact: true })).toBeVisible();
  await expect(page.getByText("Para: destino@exemplo.invalid")).toBeVisible();
  await page.getByRole("button", { name: "Confirmar envio" }).click();
  await expect(page.getByText("Envio confirmado pelo serviço.")).toBeVisible();
});

test("não oferece a pesquisa quando a leitura está desligada", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.route("**/api/v1/consultas/pesquisarGmail", (rota) =>
    rota.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { disponivel: false, resultados: [] } }),
    }),
  );
  const verificacao = page.waitForResponse((resposta) =>
    resposta.url().includes("/api/v1/consultas/pesquisarGmail"),
  );
  await page.goto("/drive");
  await verificacao;
  await expect(page.getByRole("heading", { name: "Drive", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pesquisar no Gmail" })).toHaveCount(0);
});
