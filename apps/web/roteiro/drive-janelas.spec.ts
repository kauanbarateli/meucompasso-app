import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

const original = "Pasta original";
const rascunho = "Nome ainda não salvo";

async function abrirDrive(page: Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto(ENDERECOS.drive);
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await page.getByRole("button", { name: "Nova pasta" }).click();
  await page.getByRole("textbox", { name: "Nome" }).fill(original);
  await page.getByRole("button", { name: "Criar pasta" }).click();
  await expect(page.getByRole("link", { name: original })).toBeVisible();
  return pessoa;
}

async function abrirAcao(page: Page, nome: "Renomear" | "Mover" | "Excluir") {
  await page.getByLabel(`Ações de ${original}`).click();
  await page.getByRole("button", { name: nome, exact: true }).click();
  const janela = page.getByRole("dialog", { name: nome });
  await expect(janela).toBeVisible();
  return janela;
}

const apertarVoltar = (page: Page) => page.evaluate(() => history.back());
const retornarAFoco = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const irEVoltar = (page: Page) =>
  page.evaluate(() => {
    for (const estado of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
    window.dispatchEvent(new Event("focus"));
  });

test.skip(({ casca }) => casca !== "next", "Usa a sessão real da casca web com dados sintéticos.");

test("Esc, Voltar e Cancelar oferecem preservar o nome; duas janelas seguidas devolvem o foco", async ({
  page,
}) => {
  await abrirDrive(page);
  const acoes = page.getByLabel(`Ações de ${original}`);
  const janela = await abrirAcao(page, "Renomear");
  const nome = janela.getByRole("textbox", { name: "Nome" });
  await nome.fill(rascunho);
  for (const sair of [
    () => page.keyboard.press("Escape"),
    () => apertarVoltar(page),
    () => janela.getByRole("button", { name: "Cancelar", exact: true }).click(),
  ]) {
    await sair();
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando" }).click();
    await expect(nome).toHaveValue(rascunho);
    await expect(nome).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await expect(acoes).toBeFocused();

  for (const acao of ["Mover", "Renomear", "Excluir"] as const) {
    const outraJanela = await abrirAcao(page, acao);
    await page.keyboard.press("Escape");
    await expect(outraJanela).toHaveCount(0);
    await expect(acoes).toBeFocused();
  }
  const exclusao = await abrirAcao(page, "Excluir");
  await exclusao.getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(exclusao).toHaveCount(0);
  await expect(acoes).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Drive", exact: true })).toBeFocused();

  const novaPasta = page.getByRole("button", { name: "Nova pasta" });
  await novaPasta.click();
  await page.getByRole("textbox", { name: "Nome" }).fill("Criação descartável");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Nova pasta" })).toHaveCount(0);
  await expect(novaPasta).toBeFocused();

  await apertarVoltar(page);
  await expect(page).toHaveURL(ENDERECOS.painel);
});

test("perder a rede e a sessão durante a releitura preserva o nome até a mesma conta voltar", async ({
  page,
  context,
  baseURL,
}) => {
  const pessoa = await abrirDrive(page);
  const janela = await abrirAcao(page, "Renomear");
  const campo = page.locator('dialog[aria-label="Renomear"] input[name="valor"]');
  await campo.fill(rascunho);
  let semRede = true;
  await page.route("**/api/v1/consultas/drive", (rota) =>
    semRede ? rota.abort("internetdisconnected") : rota.continue(),
  );

  await retornarAFoco(page);
  await expect(page.getByText("Não foi possível atualizar o Drive.")).toBeVisible();
  await expect(campo).toHaveValue(rascunho);
  await expect(janela).toBeVisible();

  semRede = false;
  const origem = baseURL ?? new URL(page.url()).origin;
  await page.request.post("/api/sair", {
    headers: { origin: origem },
    form: { conta: pessoa.titular },
  });
  const recusada = page.waitForResponse("**/api/v1/consultas/drive");
  await irEVoltar(page);
  expect((await recusada).status()).toBe(401);
  const aviso = page
    .getByRole("dialog")
    .filter({ hasText: "A sessão acabou. Entre de novo para continuar." });
  await expect(aviso).toBeVisible();
  await expect(campo).toBeHidden();
  await expect(campo).toHaveValue(rascunho);

  const entrada = await context.newPage();
  await entrar(entrada, pessoa);
  await entrada.close();
  await irEVoltar(page);
  await expect(aviso).toHaveCount(0);
  await expect(janela).toBeVisible();
  await expect(campo).toHaveValue(rascunho);
  await janela.getByRole("button", { name: "Renomear" }).click();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("link", { name: rascunho })).toBeVisible();
  await expect(page.getByLabel(`Ações de ${rascunho}`)).toBeFocused();
  await apertarVoltar(page);
  await expect(page).toHaveURL(ENDERECOS.painel);
});
