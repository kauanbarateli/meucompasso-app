/** Exercita a peça pela janela de Hábitos, nas duas cascas. */
import { expect, test } from "./casca.ts";

const abriu = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: "Novo hábito", exact: true }).first();
const janela = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: "Novo hábito" });
const pergunta = (page: import("@playwright/test").Page) =>
  janela(page).getByRole("heading", { name: "Descartar alterações?" });

for (const saida of ["Escape", "Fechar", "Cancelar", "Voltar"] as const) {
  test(`rascunho consulta a última tecla ao sair por ${saida}`, async ({ page, app }) => {
    await app.abrir();
    const origem = abriu(page);
    await origem.click();
    const nome = janela(page).getByLabel("Nome do hábito");
    await nome.pressSequentially("Texto sintético");
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "Voltar") await page.goBack();
    else await janela(page).getByRole("button", { name: saida, exact: true }).click();
    await expect(pergunta(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pergunta(page)).toBeVisible();
    const continuar = janela(page).getByRole("button", { name: "Continuar editando" });
    await expect(continuar).toBeFocused();
    await continuar.click();
    await expect(nome).toBeFocused();
    await expect(nome).toHaveValue("Texto sintético");
    await janela(page).getByRole("button", { name: "Cancelar" }).click();
    await janela(page).getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela(page)).toHaveCount(0);
    await expect(origem).toBeFocused();
  });
}

test("sem mudança fecha sem pergunta; com texto avisa antes de recarregar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await abriu(page).click();
  await janela(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(janela(page)).toHaveCount(0);
  await abriu(page).click();
  await janela(page).getByLabel("Nome do hábito").fill("Texto sintético");
  expect(
    await page.evaluate(() => {
      const evento = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(evento);
      return evento.defaultPrevented;
    }),
  ).toBe(true);
  await janela(page).getByRole("button", { name: "Cancelar" }).click();
  await janela(page).getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela(page)).toHaveCount(0);
});

test("envio seguro fecha depois que a tela coberta volta", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "a cobertura por visibilidade é da casca web");
  await app.abrir();
  await abriu(page).click();
  await janela(page).getByLabel("Nome do hábito").fill("Hábito sintético");
  const liberar = await app.segurarEnvio();
  await janela(page).getByRole("button", { name: "Salvar" }).click();
  await page.goBack();
  await expect(janela(page)).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  await expect(page.locator("[data-com-conta]")).toHaveAttribute("data-sessao-por-conferir", "");
  const resposta = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/comandos") && r.request().postDataJSON().command === "criarHabito",
  );
  await liberar();
  await resposta;
  await expect
    .poll(() =>
      page
        .locator("dialog.habito-janela")
        .evaluate((el) => el.querySelector('button[aria-busy="true"]') === null),
    )
    .toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  await expect(page.locator("[data-com-conta]")).not.toHaveAttribute("data-sessao-por-conferir");
  await expect(janela(page)).toHaveCount(0);
  await expect(page.getByText("Hábito sintético").first()).toBeVisible();
});
