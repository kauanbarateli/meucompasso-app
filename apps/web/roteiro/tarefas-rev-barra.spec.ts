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
  for (const largura of [390, 768])
    test(`rev N2 ${f} em ${largura}: Capturar e assistente não se cobrem`, async ({ page }) => {
      if (f !== "capsula") await formato(page, f);
      await page.setViewportSize({ width: largura, height: 800 });
      await page.goto("/tarefas");
      await expect(menu(page)).toHaveAttribute("data-formato", f);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      expect(await cobertos(page)).toEqual([]);
    });

test("rev N3 em 390 com o painel aberto, nada flutua sobre o menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/tarefas");
  await abrir(page).click();
  await expect(menu(page)).toHaveAttribute("data-completo", "true");
  await page.waitForTimeout(600);
  const sobre = await page.evaluate(() => {
    const m = document.querySelector("aside.menu, .menu")?.getBoundingClientRect();
    return [".captura-flutuante", ".assistente-flutuante"].flatMap((nome) => {
      const el = document.querySelector<HTMLElement>(nome);
      if (!m || !el?.checkVisibility()) return [];
      const c = el.getBoundingClientRect();
      const cruza = c.left < m.right && c.right > m.left && c.top < m.bottom && c.bottom > m.top;
      const alvo = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
      return cruza && el.contains(alvo) ? [`${nome} por cima do menu`] : [];
    });
  });
  expect(sobre).toEqual([]);
});

test("rev N4 menu aberto durante a troca lenta de página continua aberto", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(/_rsc=/, async (rota) => {
    await new Promise((r) => setTimeout(r, 1500));
    await rota.continue().catch(() => undefined);
  });
  await page.locator("#menu-destinos").getByRole("link").nth(1).click();
  await abrir(page).click();
  await expect(menu(page)).toHaveAttribute("data-completo", "true");
  await page.waitForTimeout(4000);
  await expect(menu(page), page.url()).toHaveAttribute("data-completo", "true", { timeout: 500 });
});

test("rev N5 onde estão os pontos coloridos da marca no Grafite", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await abrir(page).click();
  await page.waitForTimeout(800);
  const marca = page.locator(".menu-marca img").first();
  await marca.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const m = el.closest<HTMLElement>(".menu");
    if (el.parentElement) el.parentElement.style.backgroundColor = "rgb(0, 0, 0)";
    if (m) m.style.backgroundColor = "rgb(0, 0, 0)";
  });
  await page.waitForTimeout(800);
  const captura = (await marca.screenshot()).toString("base64");
  const medida = await page.evaluate(async (dados) => {
    const im = new Image();
    im.src = `data:image/png;base64,${dados}`;
    await im.decode();
    const t = document.createElement("canvas");
    t.width = im.width;
    t.height = im.height;
    const c = t.getContext("2d");
    if (!c) throw new Error("sem canvas");
    c.drawImage(im, 0, 0);
    const p = c.getImageData(0, 0, t.width, t.height).data;
    const linhas: Record<string, number> = {};
    const cores: Record<string, number> = {};
    for (let i = 0; i < p.length; i += 4)
      if (p[i] !== p[i + 1] || p[i + 1] !== p[i + 2]) {
        const y = `y${Math.floor(i / 4 / t.width)}`;
        linhas[y] = (linhas[y] ?? 0) + 1;
        const cor = `${p[i]},${p[i + 1]},${p[i + 2]}`;
        cores[cor] = (cores[cor] ?? 0) + 1;
      }
    return { l: t.width, a: t.height, linhas, cores: Object.entries(cores).slice(0, 6) };
  }, captura);
  expect(JSON.stringify(medida)).toContain('"linhas":{}');
});
