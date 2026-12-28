/** Os estados do primeiro acesso na casca do Mac, com a ponte simulada. */
import { expect, type Page, test } from "@playwright/test";

const titulo = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const abrir = async (page: Page, estados = "") => {
  await page.goto(`/primeiro-acesso?configuracao=nova${estados}`);
  await expect(titulo(page, "Oi, sou o Timbro.")).toBeVisible();
};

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
  await page.getByLabel("Como prefere que eu chame você?").fill("Clarinha");
  await botao(page, "Voltar").click();
  await expect(titulo(page, "Oi, sou o Timbro.")).toBeVisible();
  await botao(page, "Vamos começar").click();
  await expect(page.getByLabel("Como prefere que eu chame você?")).toHaveValue("Clarinha");
});
