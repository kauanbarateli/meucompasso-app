/** As saídas de uma janela não descartam o que ainda não foi salvo. */
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Finanças precisa do serviço autenticado.");

test("conta bancária protege Escape, X, Cancelar e Voltar, e fecha depois de salvar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.goto("/financas");
  const abrir = () => page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  await abrir();
  let janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toHaveCount(0);
  await abrir();
  janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByLabel("Nome da conta bancária").fill("Temporário");
  await janela.getByLabel("Nome da conta bancária").fill("");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toHaveCount(0);
  for (const saida of ["Escape", "Fechar", "Cancelar", "Voltar"] as const) {
    await abrir();
    janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
    const nome = janela.getByLabel("Nome da conta bancária");
    await nome.fill("Conta sintética");
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "Voltar") await page.goBack();
    else await janela.getByRole("button", { name: saida, exact: true }).click();
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando" }).click();
    await expect(nome).toHaveValue("Conta sintética");
    await janela.getByRole("button", { name: "Cancelar" }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toHaveCount(0);
  }
  await abrir();
  janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByLabel("Nome da conta bancária").fill("Conta sintética");
  await janela.getByLabel("Saldo inicial em R$").fill("0");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
});

test("a edição de lançamento também pede confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Novo lançamento" }).click();
  const janela = page.getByRole("dialog", { name: "Novo lançamento" });
  await janela.getByLabel("Descrição").fill("Lançamento sintético");
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Descrição")).toHaveValue("Lançamento sintético");
});

test("as demais janelas com escrita mantêm o rascunho", async ({ page, app }) => {
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  await page.goto("/financas");
  const criar = async (nome: string) => {
    const menu = page.locator("details.financas-criar");
    await menu.locator("summary").click();
    await menu.getByRole("button", { name: nome, exact: true }).click();
  };
  const conferir = async (
    janela: import("@playwright/test").Locator,
    campo: string,
    texto: string,
  ) => {
    await janela.getByLabel(campo, { exact: true }).fill(texto);
    await janela.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando" }).click();
    await expect(janela.getByLabel(campo, { exact: true })).toHaveValue(texto);
    await janela.getByRole("button", { name: "Fechar", exact: true }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toHaveCount(0);
  };

  await criar("Conta a pagar");
  await conferir(
    page.getByRole("dialog", { name: "Adicionar conta" }),
    "Nome da conta",
    "Conta sintética",
  );
  await criar("Transferência");
  await conferir(
    page.getByRole("dialog", { name: "Transferência" }),
    "Descrição",
    "Transferência sintética",
  );
  await criar("Cartão");
  await conferir(
    page.getByRole("dialog", { name: "Adicionar cartão" }),
    "Nome do cartão",
    "Cartão sintético",
  );
  await criar("Cartão");
  let janela = page.getByRole("dialog", { name: "Adicionar cartão" });
  await janela.getByLabel("Nome do cartão").fill("Cartão sintético");
  await janela.getByLabel("Dia do fechamento").selectOption("10");
  await janela.getByLabel("Dia do vencimento").selectOption("20");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await criar("Compra no cartão");
  await conferir(
    page.getByRole("dialog", { name: "Compra no cartão" }),
    "Descrição",
    "Compra sintética",
  );
  await criar("Compra no cartão");
  janela = page.getByRole("dialog", { name: "Compra no cartão" });
  await janela.getByLabel("Descrição").fill("Compra sintética");
  await janela.getByLabel("Valor total em R$").fill("3,00");
  await janela.getByLabel("Número de parcelas").fill("3");
  await janela.getByLabel("Data da compra").fill("2026-03-18");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);

  await page.getByRole("button", { name: "Ver faturas de Cartão sintético" }).click();
  let faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético" });
  await faturas.getByLabel("Fatura", { exact: true }).selectOption({ index: 1 });
  await faturas.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(faturas).toHaveCount(0);
  await page.getByRole("button", { name: "Ver faturas de Cartão sintético" }).click();
  faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético" });
  await faturas.getByRole("button", { name: "Pagar fatura" }).click();
  janela = page.getByRole("dialog", { name: "Pagar fatura" });
  await janela.getByLabel("Valor pago em R$").fill("1,00");
  await janela.getByRole("button", { name: "Voltar" }).click();
  faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético" });
  await faturas.getByRole("button", { name: "Pagar fatura" }).click();
  await expect(janela.getByLabel("Valor pago em R$")).toHaveValue("1,00");
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await page.getByRole("button", { name: "Ver faturas de Cartão sintético" }).click();
  faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético" });
  await faturas.getByRole("button", { name: "Estorno, juros ou ajuste" }).click();
  janela = page.getByRole("dialog", { name: "Estorno, juros ou ajuste" });
  await janela.getByLabel("Descrição").fill("Ajuste sintético");
  await janela.getByRole("button", { name: "Voltar" }).click();
  await page
    .getByRole("dialog", { name: "Faturas de Cartão sintético" })
    .getByRole("button", { name: "Estorno, juros ou ajuste" })
    .click();
  await expect(janela.getByLabel("Descrição")).toHaveValue("Ajuste sintético");
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();

  await page.getByRole("button", { name: "Nova meta" }).click();
  await conferir(page.getByRole("dialog", { name: "Nova meta" }), "Nome da meta", "Meta sintética");
  await page.getByRole("button", { name: "Nova meta" }).click();
  janela = page.getByRole("dialog", { name: "Nova meta" });
  await janela.getByLabel("Nome da meta").fill("Meta sintética");
  await janela.getByLabel("Valor da meta em R$").fill("100,00");
  await janela.getByLabel("Prazo").fill("2026-12-18");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await page.getByRole("button", { name: "Registrar aporte em Meta sintética" }).click();
  await conferir(
    page.getByRole("dialog", { name: "Registrar aporte" }),
    "Valor do aporte em R$",
    "10,00",
  );

  await page.getByRole("button", { name: "Definir limites" }).click();
  janela = page.getByRole("dialog", { name: /Limites de/ });
  await janela.getByLabel("Limite de Alimentação em R$").fill("45,00");
  await page
    .locator('button[aria-label="Ocultar valores"]')
    .evaluate((botao: HTMLButtonElement) => botao.click());
  await expect(janela.getByText("Valores ocultos")).toBeVisible();
  await page
    .locator('button[aria-label="Mostrar valores"]')
    .evaluate((botao: HTMLButtonElement) => botao.click());
  await expect(janela.getByLabel("Limite de Alimentação em R$")).toHaveValue("45,00");
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
});

test("índices escritos na importação pedem confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  let janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await janela.getByLabel("Saldo inicial em R$").fill("0");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n"),
  });
  await janela.getByLabel("Coluna da data").fill("4");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Coluna da data")).toHaveValue("4");
});

test("voltar da edição da conta preserva os campos escritos", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data;
  await page.locator("summary", { hasText: "Criar" }).click();
  await page.getByRole("button", { name: "Conta a pagar", exact: true }).click();
  let janela = page.getByRole("dialog", { name: "Adicionar conta" });
  await janela.getByLabel("Nome da conta").fill("Conta sintética");
  await janela.getByLabel("Valor em R$").fill("10,00");
  await janela.getByLabel("Vencimento").fill(hoje);
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(janela).toHaveCount(0);
  await expect
    .poll(async () => {
      const leitura = await page.request.get("/api/v1/consultas/contasDoMes", {
        headers: app.cabecalhos(),
      });
      if (!leitura.ok()) return false;
      const { contas } = (await leitura.json()).data;
      return contas.some((conta: { nome: string }) => conta.nome === "Conta sintética");
    })
    .toBe(true);
  await page
    .getByRole("button", { name: /Conta sintética/ })
    .first()
    .click();
  janela = page.getByRole("dialog", { name: "Conta sintética" });
  await janela.getByRole("button", { name: "Editar conta" }).click();
  janela = page.getByRole("dialog", { name: "Editar conta" });
  await janela.getByLabel("Nome da conta").fill("Edição preservada");
  await janela.getByRole("button", { name: "Voltar" }).click();
  janela = page.getByRole("dialog", { name: "Conta sintética" });
  await janela.getByRole("button", { name: "Editar conta" }).click();
  janela = page.getByRole("dialog", { name: "Editar conta" });
  await expect(janela.getByLabel("Nome da conta")).toHaveValue("Edição preservada");
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
});
