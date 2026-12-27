import { expect, test } from "@playwright/test";

test("no Mac a Agenda informa a falta de internet e guarda o rascunho até salvar", async ({
  page,
}) => {
  await page.goto("/?fuso=America%2FSao_Paulo");
  const bloco = page.locator(".bloco").filter({
    has: page.getByRole("heading", { name: "Agenda", exact: true }),
  });
  await expect(bloco.getByRole("link", { name: "Ver agenda" })).toBeVisible();

  async function ligarInternet(ligada: boolean) {
    await page.evaluate((ligada) => {
      window.ponteSimulada.semInternet = !ligada;
      window.dispatchEvent(new Event("focus"));
    }, ligada);
  }

  await ligarInternet(false);
  await expect(bloco.getByText("A Agenda precisa de internet para atualizar.")).toBeVisible();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Agenda sem internet" })).toBeVisible();
  await expect(
    page.getByText("A Agenda precisa de internet para carregar a semana."),
  ).toBeVisible();

  await ligarInternet(true);
  await page.getByRole("button", { name: "Novo evento", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  const titulo = janela.getByLabel("Título", { exact: true });
  await titulo.fill("Rascunho sintético no Mac");

  await ligarInternet(false);
  await expect(janela.getByText("A Agenda precisa de internet para atualizar.")).toBeVisible();
  await janela.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(janela.getByText(/Ainda não chegou a confirmação/)).toBeVisible();
  await expect(titulo).toHaveValue("Rascunho sintético no Mac");

  await ligarInternet(true);
  await janela.getByRole("button", { name: "Enviar novamente" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByRole("button", { name: /Rascunho sintético no Mac/ })).toHaveCount(1);
});
