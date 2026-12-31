/** Os estados do primeiro acesso na casca do Mac, com a ponte simulada. */
import { lerProduto } from "@app/base/produto";
import { expect, type Page, test } from "@playwright/test";
import { conferirDesenho } from "./cartao-da-entrada.ts";

const BOAS_VINDAS = `Boas-vindas ao ${lerProduto().nome}`;
const titulo = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const abrir = async (page: Page, estados = "") => {
  await page.goto(`/primeiro-acesso?configuracao=nova${estados}`);
  await expect(titulo(page, BOAS_VINDAS)).toBeVisible();
};

test("estado sem conta configurada: boas-vindas e perfil no cartão, sem personagem", async ({
  page,
}) => {
  await abrir(page);
  await conferirDesenho(page, "primeiro acesso");
  await expect(page.locator(".moldura-principal img:visible")).toHaveCount(2);
  await botao(page, "Vamos começar").click();
  await expect(page.getByText("Escolha o nome que aparece na saudação.")).toBeVisible();
  await expect(page.locator(".moldura-principal img:visible")).toHaveCount(2);
  await expect(page.locator(".moldura-alto img")).toHaveCount(1);
  await expect(botao(page, "Usar só o nome")).toBeVisible();
  await conferirDesenho(page, "perfil");
});

/** Vai das boas-vindas até a etapa das contas, deixando as outras para depois. */
async function ateAsContas(page: Page) {
  await botao(page, "Vamos começar").click();
  await botao(page, "Usar só o nome").click();
  await botao(page, "Decidir depois").click();
}

test("conta sem Cofre tem uma etapa a menos, e módulo desligado não oferece bloco", async ({
  page,
}) => {
  await abrir(page, "&desativado=habitos");
  await expect(page.getByText("Proteja o seu Cofre.")).toHaveCount(0);
  await botao(page, "Vamos começar").click();
  await expect(page.getByText("Etapa 1 de 4")).toBeVisible();
  await botao(page, "Usar só o nome").click();
  await expect(titulo(page, "O que você quer ver?")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Tarefas" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Hábitos" })).toHaveCount(0);
});

for (const [estado, nome, acao] of [
  ["nenhuma", "Suas contas", "Agora não"],
  ["sem_servico", "Suas contas", "Continuar"],
  ["uma", "Conta conectada", "Revisar e começar"],
  ["duas", "Contas conectadas", "Revisar e começar"],
  ["parada", "Conexão interrompida", "Continuar sem conectar"],
] as const) {
  test(`contas no estado ${estado}`, async ({ page }) => {
    await abrir(page, `&contas=${estado}`);
    await ateAsContas(page);
    await expect(titulo(page, nome)).toBeVisible();
    if (estado === "sem_servico")
      await expect(page.getByText("Não há serviço para conectar agora.")).toBeVisible();
    await botao(page, acao).click();
    await expect(page.getByText("Etapa 4 de 4")).toBeVisible();
    // Conta parada não é "conectada" na revisão.
    const linha = page.getByRole("button", { name: /^Suas contas/ });
    if (estado === "parada") await expect(linha).toContainText("Precisa reconectar");
  });
}

for (const envio of ["ligado", "desligado"] as const) {
  test(`a revisão com o envio de e-mail ${envio}`, async ({ page }) => {
    await abrir(page, `&contas=nenhuma${envio === "desligado" ? "&envio=desligado" : ""}`);
    await ateAsContas(page);
    await botao(page, "Agora não").click();
    await expect(page.getByText("Etapa 4 de 4")).toBeVisible();
    await expect(botao(page, "Abrir meu dia")).toBeVisible();
    await expect(page.getByText("pelo link que enviamos")).toHaveCount(envio === "ligado" ? 1 : 0);
  });
}

test("outro aparelho andou: vale o que está na conta", async ({ page }) => {
  await page.goto("/primeiro-acesso?configuracao=conflito&contas=nenhuma");
  await botao(page, "Vamos começar").click();
  await expect(page.getByRole("alert")).toContainText("mudou em outro aparelho");
  await expect(titulo(page, "Suas contas")).toBeVisible();
});

test("voltar uma etapa guarda o que foi escrito e ainda não gravado", async ({ page }) => {
  await abrir(page);
  await botao(page, "Vamos começar").click();
  await page.getByLabel("Nome para a saudação").fill("Clarinha");
  await botao(page, "Voltar").click();
  await expect(titulo(page, BOAS_VINDAS)).toBeVisible();
  await botao(page, "Vamos começar").click();
  await expect(page.getByLabel("Nome para a saudação")).toHaveValue("Clarinha");
});

/** A conta que parou no meio, como o serviço a guarda. */
const PARADA = {
  id: "00000000-0000-4000-8000-000000000001",
  version: 2,
  current_step: "painel",
  completed_steps: ["boas_vindas", "perfil"],
  skipped_steps: [],
  finished: false,
  finished_at: null,
  resume_seen: false,
};

test("abrir o app com a configuração pela metade leva a Voltar de onde parou", async ({ page }) => {
  await page.addInitScript((valor) => {
    if (!sessionStorage.getItem("memoria.configuracao"))
      sessionStorage.setItem("memoria.configuracao", valor);
  }, JSON.stringify(PARADA));
  await page.goto("/");
  await expect(titulo(page, "Voltar de onde parou")).toBeVisible();
  await botao(page, "Usar o app agora").click();
  // No mesmo uso, o Painel não puxa de volta.
  await expect(titulo(page, "Voltar de onde parou")).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test("sair no meio leva ao Painel sem recarregar, e nada puxa de volta", async ({ page }) => {
  await abrir(page);
  await botao(page, "Vamos começar").click();
  await botao(page, "Usar só o nome").click();
  await botao(page, "Continuar depois").click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(titulo(page, "Voltar de onde parou")).toHaveCount(0);
});

test("o Cofre que responde depois do andamento ainda é a primeira tela", async ({ page }) => {
  await page.addInitScript(
    (valor) => {
      if (!sessionStorage.getItem("memoria.configuracao"))
        sessionStorage.setItem("memoria.configuracao", valor);
    },
    JSON.stringify({ ...PARADA, current_step: "cofre" }),
  );
  await page.goto("/primeiro-acesso?configuracao=nova&cofre=lento");
  await expect(titulo(page, "Proteja o seu Cofre")).toBeVisible();
});

test("enquanto o Cofre não responde, há como sair para o Painel", async ({ page }) => {
  await page.goto("/primeiro-acesso?configuracao=nova&cofre=mudo");
  await botao(page, "Ir para o Painel").click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});
