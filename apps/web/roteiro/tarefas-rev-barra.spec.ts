import type { Page } from "@playwright/test";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";

const menu = (page: Page) => page.locator(".navegador");
const abrir = (page: Page) => page.getByRole("button", { name: "Abrir menu", exact: true });
test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");
let acesso: Acesso;
test.beforeEach(async ({ page }) => {
  acesso = await criarConta();
  await entrar(page, acesso);
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
});

async function formato(page: Page, next: string) {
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

/** Quem está por cima do centro de cada botão visível: vazio quando o próprio botão. */
const cobertos = (page: Page) =>
  page.evaluate(() => {
    const nomes = [".captura-flutuante", ".assistente-flutuante", ".navegador-captura button"];
    return nomes.flatMap((nome) => {
      const el = document.querySelector<HTMLElement>(nome);
      if (!el?.checkVisibility()) return [];
      const c = el.getBoundingClientRect();
      const pontos = [
        [c.left + 6, c.top + c.height / 2],
        [c.left + c.width / 2, c.top + c.height / 2],
        [c.right - 6, c.top + c.height / 2],
      ];
      const alvos = pontos
        .map(([x = 0, y = 0]) => document.elementFromPoint(x, y))
        .filter((alvo) => !el.contains(alvo))
        .map((alvo) => `${nome} sob ${alvo?.outerHTML.slice(0, 90) ?? "fora"}`);
      return alvos.length
        ? [...alvos, `${nome} x${c.x} y${c.y} l${c.width} a${c.height}`]
        : [];
    });
  });

for (const f of ["capsula", "borda", "indice", "veleiro"])
  for (const largura of [320, 390, 768])
    test(`rev N2 ${f} em ${largura}: Capturar e assistente não se cobrem`, async ({ page }) => {
      if (f !== "capsula") await formato(page, f);
      await page.setViewportSize({ width: largura, height: 800 });
      await page.goto("/tarefas");
      await expect(menu(page)).toHaveAttribute("data-formato", f);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      expect(await cobertos(page)).toEqual([]);
    });

test("rev N8 Painel em 320: quem está sobre o assistente", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Perguntar ao Timbro" }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await cobertos(page)).toEqual([]);
  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click({ timeout: 4000 });
  await expect(page.getByRole("dialog", { name: "Timbro" })).toBeVisible({ timeout: 3000 });
  for (const nome of ["O que falta fazer hoje?", "Perguntar"])
    await expect(
      page.getByRole("dialog", { name: "Timbro" }).getByRole("button", { name: nome, exact: true }),
    ).toBeVisible({ timeout: 2000 });
});
