/** Revisão: o período escolhido fica no endereço, e desfazer volta só a última conclusão. */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { atualizarRoteador } from "./roteador.ts";

const lista = (page: Page) => page.locator(".tarefas-lista");
const noEndereco = (page: Page) => new URL(page.url()).searchParams.get("periodo");

async function escolher(page: Page, nome: string, valor: string) {
  const botao = lista(page).getByRole("button", { name: nome, exact: true });
  if (await botao.isVisible()) await botao.click();
  else await lista(page).getByRole("combobox", { name: "Período", exact: true }).selectOption(valor);
}

for (const width of [1440, 390]) {
  test(`o período continua no endereço · ${width}`, async ({ page, app, casca }) => {
    test.skip(casca !== "next", "Quem reescreve o endereço é o roteador da casca web.");
    await page.setViewportSize({ width, height: 844 });
    await app.abrir();
    await app.tarefaDeOntem("Tarefa sintética do período");
    await page.goto("/tarefas");
    const linha = lista(page).locator(".tarefas-linha");
    await expect(linha).toHaveCount(1);
    await escolher(page, "Próximas", "proximas");
    await expect(linha).toHaveCount(0);
    expect(noEndereco(page)).toBe("proximas");
    await atualizarRoteador(page);
    expect(noEndereco(page)).toBe("proximas");
    await expect(linha).toHaveCount(0);
    await page.reload();
    await expect(lista(page).locator(".tarefas-barra")).toBeVisible();
    expect(noEndereco(page)).toBe("proximas");
    await expect(linha).toHaveCount(0);
    await page.goto("/projetos");
    await page.goBack();
    await expect(lista(page).locator(".tarefas-barra")).toBeVisible();
    expect(noEndereco(page)).toBe("proximas");
    await escolher(page, "Todas", "");
    await expect(linha).toHaveCount(1);
    await atualizarRoteador(page);
    expect(noEndereco(page)).toBeNull();
    await expect(linha).toHaveCount(1);
  });
}

test("desfazer volta só a última de duas conclusões", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "Os prazos são sintéticos.");
  await app.abrir();
  await page.evaluate(() => {
    window.memoria.tarefaDeOntem("Primeira do par", { prazo: "amanha" });
    window.memoria.tarefaDeOntem("Segunda do par", { prazo: "amanha" });
  });
  await page.locator('nav a[href="/tarefas"]').first().click();
  for (const nome of ["Primeira do par", "Segunda do par"]) {
    await lista(page).getByRole("checkbox", { name: `Concluir ${nome}` }).click();
    await expect(lista(page).getByRole("checkbox", { name: `Reabrir ${nome}` })).toBeChecked();
  }
  await lista(page).getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(lista(page).getByRole("checkbox", { name: "Concluir Segunda do par" })).toBeVisible();
  await expect(lista(page).getByRole("checkbox", { name: "Reabrir Primeira do par" })).toBeChecked();
});

test("desfazer dentro de Hoje devolve a tarefa ao mesmo período", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "O horário de hoje é sintético.");
  await app.abrir();
  await page.evaluate(() => window.memoria.tarefaDaWeb("Tarefa de hoje", "open", "14:30"));
  await page.locator('nav a[href="/tarefas"]').first().click();
  await escolher(page, "Hoje", "hoje");
  const caixa = lista(page).getByRole("checkbox", { name: "Concluir Tarefa de hoje" });
  await caixa.click();
  await expect(caixa).toHaveCount(0);
  await lista(page).getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(caixa).toBeVisible();
  await expect(caixa).not.toBeChecked();
});
