import type { Page } from "@playwright/test";
import { type Casca, expect, test } from "./casca.ts";

const coluna = (page: Page, nome: string) => page.getByRole("region", { name: nome, exact: true });
const alca = (page: Page, titulo: string) =>
  page.getByRole("button", { name: `Mover ${titulo}`, exact: true });
const cartao = (page: Page, titulo: string) =>
  page
    .locator("li.quadro-cartao")
    .filter({ has: page.getByRole("button", { name: titulo, exact: true }) });
const ordem = (page: Page, nome = "A fazer") =>
  coluna(page, nome).locator("button[data-tarefa]").allTextContents();

async function abrir(page: Page, app: Casca, quantas: number) {
  await app.abrir();
  for (let i = 1; i <= quantas; i++)
    await app.tarefaDeOntem(`Cartão ${String(i).padStart(2, "0")}`);
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  await expect(coluna(page, "A fazer").locator("button[data-tarefa]").first()).toBeVisible();
}
async function caixa(_page: Page, alvo: ReturnType<typeof cartao>) {
  const c = await alvo.boundingBox();
  if (!c) throw new Error("sem caixa");
  return c;
}
const esperar = (page: Page) => page.waitForTimeout(250);

test("arraste no próprio cartão não muda a ordem", async ({ page, app }) => {
  await abrir(page, app, 4);
  const antes = await ordem(page);
  const envios = await page.evaluate(() => window.memoria.enviosPorNome.moverTarefa ?? 0);
  const a = await caixa(page, alca(page, antes[0] as string) as never);
  await page.mouse.move(a.x + 20, a.y + 20);
  await page.mouse.down();
  await page.mouse.move(a.x + 20, a.y + 28, { steps: 4 });
  await page.mouse.up();
  await esperar(page);
  expect(await ordem(page)).toEqual(antes);
  expect(await page.evaluate(() => window.memoria.enviosPorNome.moverTarefa ?? 0)).toBe(envios);
});

test("arraste entre cartões preserva o destino indicado", async ({ page, app }) => {
  await abrir(page, app, 4);
  const antes = await ordem(page);
  const a = await caixa(page, alca(page, antes[3] as string) as never);
  const destino = cartao(page, antes[1] as string);
  const b = await caixa(page, destino);
  await page.mouse.move(a.x + 20, a.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + 10, { steps: 12 });
  // A marca desloca os cartões: mira novamente a caixa que está na tela agora.
  const atual = await caixa(page, destino);
  await page.mouse.move(atual.x + atual.width / 2, atual.y + 3);
  const marcado = page
    .locator("li.quadro-destino + li.quadro-cartao")
    .filter({ has: page.getByRole("button", { name: antes[1] as string, exact: true }) });
  await expect(marcado).toBeVisible();
  const marca = await caixa(page, coluna(page, "A fazer").locator("li.quadro-destino"));
  await page.mouse.move(marca.x + marca.width / 2, marca.y + marca.height / 2);
  await page.mouse.up();
  await expect.poll(() => ordem(page)).toEqual([antes[0], antes[3], antes[1], antes[2]]);
});

test("movimento com mais de 30 cartões conserva visibilidade e foco", async ({ page, app }) => {
  await app.abrir();
  await page.evaluate(() => {
    for (let i = 1; i <= 32; i++)
      window.memoria.tarefaDeOntem(`Andando ${i}`, { situacao: "in_progress" });
    window.memoria.tarefaDeOntem("Quero iniciar");
  });
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  await cartao(page, "Quero iniciar").getByRole("button", { name: "Iniciar", exact: true }).click();
  await expect(alca(page, "Quero iniciar")).toBeVisible();
  await expect(alca(page, "Quero iniciar")).toBeFocused();
});

test("âncora depois do último cartão visível usa a coluna completa", async ({ page, app }) => {
  await abrir(page, app, 36);
  const antes = await ordem(page);
  const ultimo = antes[29] as string;
  await alca(page, ultimo).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(alca(page, ultimo)).toBeVisible();
  await expect(alca(page, ultimo)).toBeFocused();
  await coluna(page, "A fazer").getByRole("button", { name: "Ver mais em A fazer" }).click();
  expect((await ordem(page)).indexOf(ultimo)).toBe(30);
});

test("confirmação pendente permanece acessível no quadro", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Presa");
  await page.locator('nav a[href="/tarefas"]').first().click();
  const soltar = await app.segurarEnvio();
  await page.getByRole("checkbox", { name: "Concluir Presa" }).click();
  await soltar("sem_chegar");
  const anterior = page.getByRole("button", { name: "Confirmar alteração anterior" });
  await expect(anterior).toBeVisible();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  await cartao(page, "Presa").getByRole("button", { name: "Iniciar", exact: true }).click();
  await expect(anterior).toBeVisible();
});

test("recusa relê a lista e retira o aviso de movimento", async ({ page, app }) => {
  await abrir(page, app, 2);
  const antes = await page.evaluate(() => window.memoria.consultasPorNome.listaDeTarefas ?? 0);
  const soltar = await app.segurarEnvio();
  await cartao(page, "Cartão 01").getByRole("button", { name: "Iniciar", exact: true }).click();
  await soltar("recusada");
  await expect
    .poll(() => page.evaluate(() => window.memoria.consultasPorNome.listaDeTarefas ?? 0))
    .toBeGreaterThan(antes);
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
});

test("alça aceita Enter, clique e cancela ao sair com Tab", async ({ page, app }) => {
  await abrir(page, app, 2);
  const [um] = await ordem(page);
  const alvo = alca(page, um as string);
  await alvo.focus();
  await page.keyboard.press("Enter");
  await expect(alvo).toHaveAttribute("aria-pressed", "true");
  await alvo.evaluate((b: HTMLElement) => b.click());
  await expect(alvo).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Tab");
  await expect(page.getByText("Soltar aqui")).toHaveCount(0);
});
