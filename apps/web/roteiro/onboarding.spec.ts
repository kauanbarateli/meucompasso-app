/** A configuração inicial de quem acaba de se cadastrar, do começo ao fim e nos desvios. */
import { randomBytes } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A configuração com banco é da casca web.");

const titulo = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function abrirNova(page: Page) {
  const acesso = await criarConta("America/Sao_Paulo", { comConfiguracao: true });
  await entrar(page, acesso);
  await page.goto("/primeiro-acesso");
  await expect(titulo(page, "Oi, sou o Timbro.")).toBeVisible();
  return acesso;
}

/** Outro aparelho: entra de novo, sem nada do que a primeira janela viu. */
async function outroAparelho(browser: Browser, { email, senha }: Acesso) {
  const contexto = await browser.newContext();
  const page = await contexto.newPage();
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(senha);
  await botao(page, "Entrar").click();
  return page;
}

async function ateOPainel(page: Page) {
  await botao(page, "Vamos começar").click();
  await botao(page, "Usar só o nome").click();
  await expect(titulo(page, "O que você quer ver?")).toBeVisible();
}

test("do começo ao fim: cada etapa grava, e o nome preferido vale na saudação", async ({
  page,
}) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  await expect(titulo(page, "Seu perfil")).toBeFocused();
  await page.getByLabel("Como prefere que eu chame você?").fill("Clarinha");
  await botao(page, "Continuar").click();

  await expect(page.getByText("Etapa 2 de 5")).toBeVisible();
  await page.getByRole("checkbox", { name: "Finanças" }).uncheck();
  await botao(page, "Continuar").click();

  await expect(titulo(page, "Proteja o seu Cofre")).toBeVisible();
  // Nenhum campo do Cofre entra nesta página.
  await expect(page.locator("input")).toHaveCount(0);
  await botao(page, "Configurar o Cofre depois").click();
  await expect(titulo(page, "Suas contas")).toBeVisible();
  // "Continuar" quando o ambiente não oferece serviço nenhum.
  await page.getByRole("button", { name: /^(Agora não|Continuar)$/ }).click();

  await expect(titulo(page, "Comece no seu ritmo")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Seu perfil/ })).toContainText("Clarinha");
  await botao(page, "Abrir meu dia").click();
  await expect(
    page.getByRole("heading", { name: "O que você quer organizar primeiro?" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /Clarinha/ })).toBeVisible();
  await botao(page, "Fazer depois").click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Contas a pagar" })).toHaveCount(0);
});

test("sair no meio: o convite chama uma vez, e depois a volta é por Ajustes", async ({
  page,
  browser,
}) => {
  const acesso = await abrirNova(page);
  await ateOPainel(page);
  await page.reload();
  await expect(titulo(page, "O que você quer ver?")).toBeVisible();
  await botao(page, "Continuar depois").click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  // No mesmo uso, o Painel não puxa de volta, nem indo a outra tela e voltando.
  await page.getByRole("link", { name: "Tarefas", exact: true }).click();
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(page).toHaveURL(ENDERECOS.painel);
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain(
    "configuracao",
  );

  const segunda = await outroAparelho(browser, acesso);
  await expect(segunda).toHaveURL(/\/primeiro-acesso$/);
  await expect(titulo(segunda, "Voltar de onde parou")).toBeVisible();
  await botao(segunda, "Usar o app agora").click();
  await expect(segunda).toHaveURL(ENDERECOS.painel);
  await segunda.context().close();

  const terceira = await outroAparelho(browser, acesso);
  await expect(terceira.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await terceira.goto("/ajustes/perfil");
  await botao(terceira, "Continuar a configuração").click();
  await expect(titulo(terceira, "Voltar de onde parou")).toBeVisible();
  await botao(terceira, "Retomar configuração").click();
  await expect(titulo(terceira, "O que você quer ver?")).toBeVisible();
  await terceira.context().close();
});

test("sair com texto escrito grava antes; sem conseguir, pergunta", async ({ page, context }) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  const chamado = page.getByLabel("Como prefere que eu chame você?");
  await chamado.fill("Clarinha");
  await context.setOffline(true);
  await botao(page, "Continuar depois").click();
  const pergunta = page.getByRole("alert").filter({ hasText: "Não deu para guardar" });
  await expect(pergunta).toBeVisible();
  await botao(page, "Ficar nesta etapa").click();
  await expect(pergunta).toHaveCount(0);
  await expect(chamado).toHaveValue("Clarinha");

  await context.setOffline(false);
  await botao(page, "Continuar depois").click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await page.goto("/primeiro-acesso");
  await expect(chamado).toHaveValue("Clarinha");
});

test("com o recorte da foto aberto não há como continuar e perdê-la", async ({ page }) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  await botao(page, "Adicionar foto").click();
  await expect(botao(page, "Continuar")).toHaveCount(0);
  await expect(page.getByLabel("Como prefere que eu chame você?")).toBeHidden();
  await botao(page, "Cancelar").click();
  await expect(botao(page, "Continuar")).toBeVisible();
});

test("quem veio do aplicativo continua sabendo disso depois do Cofre e de Ajustes", async ({
  page,
}) => {
  await abrirNova(page);
  await page.goto("/primeiro-acesso?origem=app");
  await ateOPainel(page);
  await botao(page, "Decidir depois").click();
  await botao(page, "Criar a senha do Cofre").click();
  await expect(page).toHaveURL(/\/cofre\?origem=onboarding&de=app$/);
  await botao(page, "Voltar à configuração").click();
  await expect(page).toHaveURL(/\/primeiro-acesso\?origem=app$/);
  await expect(titulo(page, "Proteja o seu Cofre")).toBeVisible();

  // A volta do Google é uma carga inteira em Ajustes, sem a marca no endereço.
  await page.goto("/ajustes/perfil");
  await botao(page, "Continuar a configuração").click();
  await botao(page, "Retomar configuração").click();
  await botao(page, "Continuar depois").click();
  await expect(
    page.getByRole("heading", { name: "Conta pronta. Volte ao aplicativo." }),
  ).toBeVisible();
});

test("outro aparelho andou: vale o que está na conta", async ({ page, browser }) => {
  const acesso = await abrirNova(page);
  await ateOPainel(page);
  const segunda = await outroAparelho(browser, acesso);
  await botao(segunda, "Retomar configuração").click();
  await botao(segunda, "Decidir depois").click();
  await expect(titulo(segunda, "Proteja o seu Cofre")).toBeVisible();
  await segunda.context().close();

  await botao(page, "Decidir depois").click();
  // O anúncio de rota do Next também é um alerta: o filtro escolhe o da tela.
  await expect(
    page.getByRole("alert").filter({ hasText: "mudou em outro aparelho" }),
  ).toBeVisible();
  await expect(titulo(page, "Proteja o seu Cofre")).toBeVisible();
});

test("sem internet, o que foi escrito continua e nada avança sozinho", async ({
  page,
  context,
}) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  const chamado = page.getByLabel("Como prefere que eu chame você?");
  await chamado.fill("Clarinha");
  await context.setOffline(true);
  await botao(page, "Continuar").click();
  await expect(page.getByRole("alert").filter({ hasText: "precisam de internet" })).toBeVisible();
  await expect(chamado).toHaveValue("Clarinha");
  await expect(titulo(page, "Seu perfil")).toBeVisible();
  await context.setOffline(false);
  await botao(page, "Continuar").click();
  await expect(titulo(page, "O que você quer ver?")).toBeVisible();
});

test("o Cofre é criado na página dele, e a volta segue para a etapa seguinte", async ({ page }) => {
  await abrirNova(page);
  await ateOPainel(page);
  await botao(page, "Decidir depois").click();
  await botao(page, "Criar a senha do Cofre").click();
  await expect(page).toHaveURL(/\/cofre\?origem=onboarding$/);
  await botao(page, "Voltar à configuração").click();
  await expect(titulo(page, "Proteja o seu Cofre")).toBeVisible();

  await botao(page, "Criar a senha do Cofre").click();
  const senha = `Frase sintética do roteiro ☆ ${randomBytes(4).toString("hex")}`;
  await botao(page, "Configurar Cofre").first().click();
  await page.getByLabel("Senha do Cofre", { exact: true }).fill(senha);
  await page.getByRole("checkbox", { name: /ninguém recupera/ }).check();
  await botao(page, "Gerar chave").click();
  const chave = page.getByLabel("Chave de recuperação", { exact: true });
  await expect(chave).toBeVisible({ timeout: 30_000 });
  const partes = ((await chave.textContent()) ?? "").split("-");
  await page.getByRole("checkbox", { name: /Anotei a chave/ }).check();
  await botao(page, "Continuar").click();
  for (const campo of await page.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await page
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(partes[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
  await botao(page, "Confirmar chave").click();
  await botao(page, "Continuar a configuração").click();

  await expect(titulo(page, "Suas contas")).toBeVisible();
  await expect(page.getByText("Etapa 4 de 5")).toBeVisible();
});

test("quem já tinha conta não passa pela configuração", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto("/primeiro-acesso");
  await expect(
    page.getByRole("heading", { name: "O que você quer organizar primeiro?" }),
  ).toBeVisible();
  await page.goto("/ajustes/perfil");
  await expect(page.getByRole("heading", { name: "Meu perfil" }).first()).toBeVisible();
  await expect(botao(page, "Continuar a configuração")).toHaveCount(0);
});
