import type { Page } from "@playwright/test";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";
import { COMANDOS } from "./envios.ts";

const menu = (page: Page) => page.locator(".navegador");
const secao = (page: Page) => page.locator("#ajustes-menu");
const abrir = (page: Page) => page.getByRole("button", { name: "Abrir menu", exact: true });
const pronto = (page: Page) =>
  expect(secao(page).locator("fieldset")).toHaveAttribute("aria-busy", "false");

test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");
let acesso: Acesso;
test.beforeEach(async ({ page }) => {
  acesso = await criarConta();
  await entrar(page, acesso);
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
});

/** Outro aparelho da mesma conta, só pela API. */
async function outroAparelho(page: Page, next: string) {
  const headers = { "x-app-account": acesso.titular };
  const lido = await page.request.get("/api/v1/consultas/preferenciaDoMenu", { headers });
  const { data } = await lido.json();
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...headers, origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "mudarPreferenciaDoMenu",
      operation_id: crypto.randomUUID(),
      entity_id: data.id,
      observed_version: data.version,
      after: null,
      changes: { format: { seen: data.format, next } },
      created_at: new Date().toISOString(),
    },
  });
  expect((await resposta.json()).receipt.result).toBe("applied");
}

const falhar = (page: Page) =>
  page.route(COMANDOS, (rota) => rota.abort("connectionfailed"), { times: 1 });

test("rev M1 fixar com falha ao salvar avisa a pessoa", async ({ page }) => {
  await falhar(page);
  await abrir(page).click();
  await menu(page).getByRole("button", { name: "Fixar menu" }).click();
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
  await expect(menu(page).getByRole("alert")).toContainText("Não foi possível salvar o menu");
});

test("rev M2 fixar em conflito com outro aparelho avisa a pessoa", async ({ page }) => {
  await outroAparelho(page, "borda");
  await abrir(page).click();
  await menu(page).getByRole("button", { name: "Fixar menu" }).click();
  await expect(menu(page)).toHaveAttribute("data-formato", "borda");
  await expect(menu(page).getByRole("alert")).toContainText("outro aparelho");
});

test("rev M3 falha ao recolher um grupo avisa e volta", async ({ page }) => {
  await abrir(page).click();
  const grupo = menu(page).getByRole("button", { name: "Trabalho" });
  await falhar(page);
  await grupo.click();
  await expect(menu(page).getByRole("alert")).toContainText("Não foi possível salvar o menu");
  await expect(grupo).toHaveAttribute("aria-expanded", "true");
  await grupo.click();
  await expect(grupo).toHaveAttribute("aria-expanded", "false");
  await expect(menu(page).getByRole("alert")).toHaveCount(0);
});

test("rev M4 em Ajustes: falha, nova tentativa, resposta perdida e conflito", async ({ page }) => {
  await page.goto("/ajustes");
  await pronto(page);
  const opcao = (name: string) => secao(page).getByRole("radio", { name });
  await falhar(page);
  await opcao("Veleiro").click();
  await expect(secao(page).getByRole("status")).toContainText("Não foi possível salvar o menu");
  await expect(opcao("Cápsula")).toBeChecked();
  await opcao("Veleiro").click();
  await expect(opcao("Veleiro")).toBeChecked();
  await pronto(page);
  await expect(secao(page).getByRole("status")).toBeEmpty();
  // O serviço aplica, a resposta se perde e a pessoa repete a mesma escolha.
  await page.route(
    COMANDOS,
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  await opcao("Índice").click();
  await expect(secao(page).getByRole("status")).toContainText("Não foi possível salvar o menu");
  await opcao("Índice").click();
  await expect(menu(page)).toHaveAttribute("data-formato", "indice");
  await pronto(page);
  await expect(secao(page).getByRole("status")).toBeEmpty();
  await outroAparelho(page, "borda");
  await opcao("Cápsula").click();
  await expect(secao(page).getByRole("status")).toContainText("outro aparelho");
  await expect(opcao("Borda")).toBeChecked();
  await opcao("Cápsula").click();
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
  await pronto(page);
  await page.reload();
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
});

test("rev M5 dois aparelhos de verdade: campos diferentes ficam os dois", async ({
  page,
  browser,
}) => {
  const outro = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const aba = await outro.newPage();
    await entrar(aba, acesso);
    await aba.goto("/ajustes");
    await page.goto("/ajustes");
    await pronto(aba);
    await pronto(page);
    await aba.locator("#ajustes-menu").getByRole("radio", { name: "Veleiro" }).click();
    await expect(menu(aba)).toHaveAttribute("data-formato", "veleiro");
    await pronto(aba);
    await secao(page).getByRole("checkbox").click();
    await expect(secao(page).getByRole("checkbox")).not.toBeChecked();
    await pronto(page);
    await expect(secao(page).getByRole("status")).toBeEmpty();
    await expect(menu(page)).toHaveAttribute("data-formato", "veleiro");
    await aba.reload();
    await expect(menu(aba)).toHaveAttribute("data-formato", "veleiro");
    await expect(aba.locator("#ajustes-menu").getByRole("checkbox")).not.toBeChecked();
  } finally {
    await outro.close();
  }
});

test("rev M6 área desligada sai do menu, guarda o atalho e volta no lugar", async ({ page }) => {
  const nomes = () => menu(page).locator("nav a").allTextContents();
  const antes = await nomes();
  expect(antes).toContain("Agenda");
  await page.goto("/ajustes/areas");
  await page.getByRole("button", { name: "Desativar: Agenda", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Desativar Agenda?" })
    .getByRole("button", { name: "Desativar", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Reativar: Agenda", exact: true })).toBeVisible();
  await expect.poll(nomes).toEqual(antes.filter((n) => n !== "Agenda"));
  await page.goto("/ajustes");
  await pronto(page);
  await expect(secao(page)).toContainText("Um atalho está reservado para uma área oculta.");
  await expect.poll(nomes).toEqual(antes.filter((n) => n !== "Agenda"));
  await abrir(page).click();
  await expect(menu(page).getByRole("link", { name: "Agenda", exact: true })).toHaveCount(0);
  await page.goto("/ajustes/areas");
  await page.getByRole("button", { name: "Reativar: Agenda", exact: true }).click();
  await expect(page.getByRole("button", { name: "Desativar: Agenda", exact: true })).toBeVisible();
  await expect.poll(nomes).toEqual(antes);
});

test("rev M7 a primeira pintura do servidor já traz cada formato", async ({ page }) => {
  for (const formato of ["veleiro", "borda", "indice", "capsula"]) {
    await outroAparelho(page, formato);
    for (const rota of ["/", "/tarefas", "/ajustes"]) {
      const html = await (await page.request.get(rota)).text();
      expect(html, `${formato} ${rota}`).toContain(`data-formato="${formato}"`);
    }
  }
  await outroAparelho(page, "indice");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\.js(\?|$)/, (rota) => rota.abort());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(menu(page)).toHaveAttribute("data-formato", "indice");
  await expect(menu(page)).toHaveAttribute("data-painel", "false");
  await expect(page.locator(".navegador-filtro")).toBeHidden();
  await expect(page.locator(".navegador-extras")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
