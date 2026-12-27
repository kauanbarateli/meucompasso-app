/** A resposta que se perde não vira dinheiro em dobro: salvar de novo grava um registro só. */
import type { Page } from "@playwright/test";
import { type Casca, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A porta em memória não grava Finanças.");

async function consultar(page: Page, app: Casca, nome: string) {
  const resposta = await page.request.get(`/api/v1/consultas/${nome}`, {
    headers: app.cabecalhos(),
  });
  return (await resposta.json()).data;
}

async function abrirFinancas(page: Page, app: Casca) {
  await app.abrir();
  await page.goto("/financas");
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();
}

/** Salva com a resposta perdida, vê o erro e aperta o mesmo botão de novo, sem mudar nada. */
async function salvarDuasVezes(page: Page, app: Casca, janela: string, botao: string) {
  const dialogo = page.getByRole("dialog", { name: janela });
  await app.perderProximaResposta();
  await dialogo.getByRole("button", { name: botao, exact: true }).click();
  await expect(dialogo.getByRole("alert")).toBeVisible();
  await dialogo.getByRole("button", { name: botao, exact: true }).click();
  await expect(dialogo).toHaveCount(0);
}

test("um lançamento salvo de novo é um só", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await page.getByRole("button", { name: "Novo lançamento" }).click();
  const janela = page.getByRole("dialog", { name: "Novo lançamento" });
  await janela.getByLabel("Descrição").fill("Mercado");
  await janela.getByLabel("Valor em R$").fill("120,00");
  await salvarDuasVezes(page, app, "Novo lançamento", "Salvar");

  const lido = await consultar(page, app, "extratoDoMes");
  expect(lido.lancamentos).toHaveLength(1);
  expect(lido.resultado).toBe(-12_000);
});

test("uma conta a pagar salva de novo é uma só", async ({ page, app }) => {
  await abrirFinancas(page, app);
  const { hoje } = await consultar(page, app, "contasDoMes");
  await page.goto("/");
  await page.getByRole("button", { name: "Adicionar conta", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Adicionar conta" });
  await janela.getByLabel("Nome da conta").fill("Internet");
  await janela.getByLabel("Valor em R$").fill("119,90");
  await janela.getByLabel("Vencimento").fill(hoje);
  await salvarDuasVezes(page, app, "Adicionar conta", "Salvar conta");

  const lido = await consultar(page, app, "contasDoMes");
  expect(lido.contas).toHaveLength(1);
  expect(lido.aPagar).toBe(11_990);
});

test("uma conta bancária salva de novo é uma só", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByLabel("Nome da conta bancária").fill("Corrente");
  await janela.getByLabel("Saldo inicial em R$").fill("1.000,00");
  await salvarDuasVezes(page, app, "Adicionar conta bancária", "Salvar");

  const lido = await consultar(page, app, "extratoDoMes");
  expect(lido.contasBancarias).toHaveLength(1);
  expect(lido.saldo).toBe(100_000);
});

test("desligar um tipo de aviso de novo não cria outra preferência nem acusa erro", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.goto("/ajustes/avisos");
  const tarefas = page.getByRole("checkbox", { name: "Avisos de tarefas" });
  await expect(tarefas).toBeChecked();
  await app.perderProximaResposta();
  await tarefas.click();
  const secao = page.locator("#ajustes-avisos");
  await expect(secao.getByRole("alert")).toBeVisible();
  await tarefas.click();
  await expect(tarefas).not.toBeChecked();
  await expect(secao.getByRole("alert")).toHaveCount(0);
});

test("a janela antiga não oferece desfazer um pagamento feito por outro aparelho", async ({
  page,
  app,
}) => {
  await abrirFinancas(page, app);
  const mes = await consultar(page, app, "contasDoMes");
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  await page.getByRole("button", { name: "Conta a pagar", exact: true }).click();
  const nova = page.getByRole("dialog", { name: "Adicionar conta" });
  await nova.getByLabel("Nome da conta").fill("Conta sintética");
  await nova.getByLabel("Valor em R$").fill("119,90");
  await nova.getByLabel("Vencimento").fill(mes.hoje);
  await nova.getByRole("button", { name: "Salvar conta" }).click();
  await expect(nova).toHaveCount(0);
  await page.getByRole("button", { name: /Conta sintética/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Conta sintética" });
  await detalhe.getByRole("button", { name: "Registrar pagamento" }).click();
  const confirmar = page.getByRole("dialog", { name: "Registrar pagamento" });
  const lida = await consultar(page, app, "contasDoMes");
  const conta = lida.contas.find((item: { nome: string }) => item.nome === "Conta sintética");
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "pagarConta",
      operation_id: crypto.randomUUID(),
      entity_id: conta.id,
      observed_version: conta.version,
      after: null,
      created_at: new Date().toISOString(),
      changes: {
        paid_on: { seen: null, next: mes.hoje },
        amount_cents: { seen: 11990, next: 11990 },
        account_id: { seen: null, next: null },
        category: { seen: null, next: null },
      },
    },
  });
  expect((await resposta.json()).receipt.result).toBe("applied");
  await confirmar.getByRole("button", { name: "Confirmar pagamento" }).click();
  await expect(confirmar).toHaveCount(0);
  await expect(page.getByText("Pagamento registrado.")).toHaveCount(0);
  expect((await consultar(page, app, "extratoDoMes")).lancamentos).toHaveLength(1);
});

test("o desfazer usa a versão do recibo quando a conta mudou em outra tela", async ({
  page,
  app,
}) => {
  await abrirFinancas(page, app);
  const mes = await consultar(page, app, "contasDoMes");
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  await page.getByRole("button", { name: "Conta a pagar", exact: true }).click();
  const nova = page.getByRole("dialog", { name: "Adicionar conta" });
  await nova.getByLabel("Nome da conta").fill("Conta sintética");
  await nova.getByLabel("Valor em R$").fill("119,90");
  await nova.getByLabel("Vencimento").fill(mes.hoje);
  await nova.getByRole("button", { name: "Salvar conta" }).click();
  await expect(nova).toHaveCount(0);
  await page.getByRole("button", { name: /Conta sintética/ }).click();
  await page
    .getByRole("dialog", { name: "Conta sintética" })
    .getByRole("button", { name: "Registrar pagamento" })
    .click();
  const confirmar = page.getByRole("dialog", { name: "Registrar pagamento" });
  const lida = await consultar(page, app, "contasDoMes");
  const conta = lida.contas.find((item: { nome: string }) => item.nome === "Conta sintética");
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "editarContaAPagar",
      operation_id: crypto.randomUUID(),
      entity_id: conta.id,
      observed_version: conta.version,
      after: null,
      created_at: new Date().toISOString(),
      changes: { name: { seen: "Conta sintética", next: "Conta atualizada" } },
    },
  });
  expect((await resposta.json()).receipt.result).toBe("applied");
  await confirmar.getByRole("button", { name: "Confirmar pagamento" }).click();
  await expect(confirmar).toHaveCount(0);
  const aviso = page.getByRole("status").filter({ hasText: "Pagamento registrado." });
  await aviso.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByText("Pagamento registrado.")).toHaveCount(0);
  const apos = await consultar(page, app, "contasDoMes");
  expect(apos.contas.find((item: { id: string }) => item.id === conta.id).pagaEm).toBeNull();
});
