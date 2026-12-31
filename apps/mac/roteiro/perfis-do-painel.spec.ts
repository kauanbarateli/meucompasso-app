import { expect, test } from "@playwright/test";

test("a casca abre a gestão e lembra o perfil escolhido", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
});

test("o recibo da fila entre criar Trabalho e salvar sua ordem não é outra edição", async ({
  page,
}, info) => {
  await page.goto("/?consumo=sim&acesso=conectado&armazem=persistente");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await page.evaluate(() => window.ponteSimulada.segurarProximoEnvio());
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.temEnvioSegurado())).toBe(true);
  await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
  await page.evaluate(() => window.ponteSimulada.entregarEnvio());
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.tamanhoDaFila())).toBe(0);
  const versao = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem("roteiro") ?? "{}").perfisDoPainel.version);
  await expect.poll(versao).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event("perfis-do-painel-atualizados")));
  await janela.getByLabel("Nome do perfil").fill("Trabalho da manhã");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  if (process.env.CAPTURAS && (await janela.getByRole("alert").isVisible())) {
    await page.screenshot({
      path: `../../test-results/fidelidade/MS-65/${info.project.name}-conflito.png`,
    });
  }
  await expect(janela.getByRole("alert")).toHaveCount(0);
  await expect(janela).toHaveCount(0);
  await expect.poll(versao).toBe(3);
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho da manhã" })).toBeVisible();
});
