import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { expect, test } from "./casca.ts";

const nomes = ["Ateliê", "Caderno"];

async function preparar(page: Page, app: { abrir(): Promise<unknown>; tarefaDeOntem(n: string): Promise<unknown> }) {
  await app.abrir();
  for (const nome of nomes) await app.tarefaDeOntem(nome);
  await page.reload();
  await abrirDestino(page, ENDERECOS.tarefas);
  const caixas = nomes.map((nome) =>
    page.getByRole("checkbox", { name: `Selecionar ${nome}`, exact: true }),
  );
  for (const caixa of caixas) await caixa.click();
  return {
    caixas,
    cartao: page.getByRole("button", { name: "Ateliê", exact: true }),
    botao: page.getByRole("button", { name: "Menu da tarefa Ateliê", exact: true }),
    item: page.getByRole("menuitem", { name: "Abrir", exact: true }),
  };
}

test("levi64 botao direito duas vezes e Esc", async ({ page, app }) => {
  const { caixas, cartao, botao, item } = await preparar(page, app);
  await cartao.click({ button: "right" });
  await expect(item).toBeFocused();
  await cartao.click({ button: "right" });
  await page.waitForTimeout(200);
  console.log(JSON.stringify({ caso: "duplo", foco: await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)) }));
  await page.keyboard.press("Escape");
  for (const caixa of caixas) await expect(caixa).toBeChecked();
  await expect(botao).toHaveAttribute("aria-expanded", "false");
});

test("levi64 Shift F10 duas vezes e Esc", async ({ page, app }) => {
  const { caixas, cartao, item } = await preparar(page, app);
  await cartao.press("Shift+F10");
  await expect(item).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await expect(item).toHaveCount(0);
  await page.waitForTimeout(200);
  const foco = await page.evaluate(() => document.activeElement?.tagName);
  console.log(JSON.stringify({ caso: "f10", foco }));
  expect(foco).not.toBe("BODY");
  for (const caixa of caixas) await expect(caixa).toBeChecked();
});

test("levi64 acao do menu depois do botao direito", async ({ page, app }) => {
  const { cartao, item } = await preparar(page, app);
  await cartao.click({ button: "right" });
  await item.click();
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  console.log(JSON.stringify({ caso: "acao", janelas: await page.getByRole("dialog").count(), foco: await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)) }));
});
