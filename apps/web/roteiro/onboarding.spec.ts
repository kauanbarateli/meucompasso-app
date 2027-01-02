/** A configuração inicial de quem acaba de se cadastrar, do começo ao fim e nos desvios. */
import { randomBytes } from "node:crypto";
import { lerProduto } from "@app/base/produto";
import type { Browser, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";
import { COMANDOS } from "./envios.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

test.skip(({ casca }) => casca !== "next", "A configuração com banco é da casca web.");

const BOAS_VINDAS = `Boas-vindas ao ${lerProduto().nome}`;
const titulo = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function abrirNova(page: Page) {
  const acesso = await criarConta("America/Sao_Paulo", { comConfiguracao: true });
  await entrar(page, acesso);
  await page.goto("/primeiro-acesso");
  await expect(titulo(page, BOAS_VINDAS)).toBeVisible();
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

/** A conta com o Cofre liberado, no servidor que a libera. */
async function comCofre(browser: Browser, caso: (page: Page) => Promise<void>) {
  test.setTimeout(240_000);
  const acesso = await criarConta("America/Sao_Paulo", { comConfiguracao: true });
  const servico = await subirComCofre("start", acesso.titular);
  const contexto = await browser.newContext({ baseURL: servico.origem });
  try {
    const page = await contexto.newPage();
    await entrar(page, acesso);
    await page.goto("/primeiro-acesso");
    await expect(titulo(page, BOAS_VINDAS)).toBeVisible();
    await caso(page);
  } finally {
    await contexto.close();
    await servico.parar();
  }
}

/** O título do bloco no Painel: a lista de dentro só aparece quando há contas. */
const blocoDeFinancas = (page: Page) =>
  page.getByRole("heading", { name: "Finanças", exact: true });

async function ateOPainel(page: Page) {
  await botao(page, "Vamos começar").click();
  await botao(page, "Usar só o nome").click();
  await expect(titulo(page, "O que você quer ver?")).toBeVisible();
}

test("pelo teclado, Continuar depois sai das boas-vindas e guarda o que ficou no perfil", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await abrirNova(page);
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  const depois = botao(page, "Continuar depois");
  const comecar = botao(page, "Vamos começar");
  await expect(titulo(page, BOAS_VINDAS)).toBeFocused();
  await page.keyboard.press(tab);
  await expect(comecar).toBeFocused();
  await page.keyboard.press(tab);
  await expect(depois).toBeFocused();
  await expect(depois).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();

  // A saída nas boas-vindas não conclui a etapa. Voltar sem gravar
  // também conserva o nome em memória até a pessoa decidir sair.
  await page.goto("/primeiro-acesso");
  await comecar.press("Enter");
  const saudacao = page.getByLabel("Nome para a saudação");
  await saudacao.fill("Clarinha");
  await Promise.all([page.waitForResponse(COMANDOS), botao(page, "Voltar").press("Enter")]);
  await expect(titulo(page, BOAS_VINDAS)).toBeFocused();
  await comecar.press("Enter");
  await expect(saudacao).toHaveValue("Clarinha");
  await botao(page, "Usar só o nome").focus();
  await page.keyboard.press(tab);
  await expect(depois).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page).toHaveURL(ENDERECOS.painel);
  await page.goto("/primeiro-acesso");
  await expect(saudacao).toHaveValue("Clarinha");
});

test("do começo ao fim: cada etapa grava, e o nome preferido vale na saudação", async ({
  page,
}) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  await expect(titulo(page, "Seu perfil")).toBeFocused();
  const adiar = botao(page, "Continuar depois");
  await expect(adiar).toBeEnabled();
  await page.getByLabel("Nome para a saudação").fill("Clarinha");
  await botao(page, "Continuar").click();

  // Conta sem Cofre: quatro etapas, e nenhuma é dele.
  await expect(page.getByText("Etapa 2 de 4")).toBeVisible();
  await expect(adiar).toBeEnabled();
  await page.getByRole("checkbox", { name: "Finanças" }).uncheck();
  await botao(page, "Continuar").click();

  await expect(titulo(page, "Suas contas")).toBeVisible();
  await expect(page.getByText("Etapa 3 de 4")).toBeVisible();
  await expect(adiar).toBeEnabled();
  // "Continuar" quando o ambiente não oferece serviço nenhum.
  await page.getByRole("button", { name: /^(Agora não|Continuar)$/ }).click();

  await expect(titulo(page, "Comece no seu ritmo")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Seu perfil/ })).toContainText("Clarinha");
  await expect(adiar).toBeEnabled();
  await botao(page, "Abrir meu dia").click();
  await expect(
    page.getByRole("heading", { name: "O que você quer organizar primeiro?" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /Clarinha/ })).toBeVisible();
  await botao(page, "Fazer depois").click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await expect(blocoDeFinancas(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await expect(blocoDeFinancas(page)).toHaveCount(0);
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
  const chamado = page.getByLabel("Nome para a saudação");
  await chamado.fill("Clarinha");
  await context.setOffline(true);
  await botao(page, "Continuar depois").click();
  const pergunta = page.getByRole("alert").filter({ hasText: "Não deu para guardar" });
  await expect(pergunta).toBeVisible();
  await botao(page, "Ficar nesta etapa").click();
  await expect(pergunta).toHaveCount(0);
  await expect(chamado).toHaveValue("Clarinha");

  // Gravando com sucesso, o aviso de antes some sozinho.
  await botao(page, "Continuar depois").click();
  await expect(pergunta).toBeVisible();
  await context.setOffline(false);
  await botao(page, "Continuar").click();
  await expect(titulo(page, "O que você quer ver?")).toBeVisible();
  await expect(pergunta).toHaveCount(0);

  await botao(page, "Voltar").click();
  await chamado.fill("Clara");
  await page.route(COMANDOS, async (rota) => {
    await new Promise((pronto) => setTimeout(pronto, 1_500));
    await rota.continue();
  });
  await botao(page, "Continuar depois").click();
  await expect(botao(page, "Guardando…")).toBeVisible();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await page.goto("/primeiro-acesso");
  await expect(chamado).toHaveValue("Clara");
});

test("com o recorte da foto aberto não há como continuar e perdê-la", async ({ page }) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  await botao(page, "Adicionar foto").click();
  for (const acao of ["Continuar", "Continuar depois", "Voltar"])
    await expect(botao(page, acao)).toHaveCount(0);
  await expect(page.getByLabel("Nome para a saudação")).toBeHidden();
  await botao(page, "Cancelar").click();
  await expect(botao(page, "Continuar")).toBeVisible();
});

test("o que foi pulado não volta a ser gravado por quem sai depois", async ({ page }) => {
  await abrirNova(page);
  await ateOPainel(page);
  await page.getByRole("checkbox", { name: "Finanças" }).uncheck();
  await botao(page, "Decidir depois").click();
  await expect(titulo(page, "Suas contas")).toBeVisible();
  await botao(page, "Continuar depois").click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(blocoDeFinancas(page)).toBeVisible();
});

test("outro aparelho andou: vale o que está na conta", async ({ page, browser }) => {
  const acesso = await abrirNova(page);
  await ateOPainel(page);
  const segunda = await outroAparelho(browser, acesso);
  await botao(segunda, "Retomar configuração").click();
  await botao(segunda, "Decidir depois").click();
  await expect(titulo(segunda, "Suas contas")).toBeVisible();
  // Vai mais longe que esta janela: a mesma escolha nos dois não seria conflito.
  await segunda.getByRole("button", { name: /^(Agora não|Continuar)$/ }).click();
  await expect(titulo(segunda, "Comece no seu ritmo")).toBeVisible();
  await segunda.context().close();

  await botao(page, "Decidir depois").click();
  // O anúncio de rota do Next também é um alerta: o filtro escolhe o da tela.
  await expect(
    page.getByRole("alert").filter({ hasText: "mudou em outro aparelho" }),
  ).toBeVisible();
  await expect(titulo(page, "Comece no seu ritmo")).toBeVisible();
});

test("sem internet, o que foi escrito continua e nada avança sozinho", async ({
  page,
  context,
}) => {
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  const chamado = page.getByLabel("Nome para a saudação");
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

test("com o Cofre: ele é criado na página dele, e a volta segue para a etapa seguinte", async ({
  browser,
}) => {
  await comCofre(browser, async (page) => {
    await ateOPainel(page);
    await expect(page.getByText("Etapa 2 de 5")).toBeVisible();
    await botao(page, "Decidir depois").click();
    await expect(titulo(page, "Proteja o seu Cofre")).toBeVisible();
    await expect(botao(page, "Continuar depois")).toBeEnabled();
    // Nenhum campo do Cofre entra nesta página.
    await expect(page.locator("input")).toHaveCount(0);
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
});

test("quem veio do aplicativo continua sabendo disso depois do Cofre e de Ajustes", async ({
  browser,
}) => {
  await comCofre(browser, async (page) => {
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
    // Na mesma moldura das etapas, e não num cartão solto.
    await expect(titulo(page, "Conta pronta. Volte ao aplicativo.")).toBeVisible();
  });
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

test("sem serviços, o primeiro acesso não promete uma conexão", async ({ page }) => {
  await page.route("**/api/v1/consultas/contasConectadas", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    await rota.fulfill({
      response: resposta,
      json: { ...corpo, data: { ...corpo.data, servicos: [], conexoes: [] } },
    });
  });
  await abrirNova(page);
  await botao(page, "Vamos começar").click();
  await botao(page, "Usar só o nome").click();
  await botao(page, "Decidir depois").click();
  await expect(page.getByText("Não há serviço para conectar agora.")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(/Google|Conecte o que quiser/);
  await botao(page, "Continuar").click();
  await expect(page.getByRole("button", { name: /^Suas contas/ })).toContainText(
    "Sem contas conectadas",
  );
  // O resumo relê as conexões. A resposta simulada precisa terminar antes de fechar a página.
  await page.unrouteAll({ behavior: "wait" });
});
