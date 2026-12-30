// capturas: MC30-01MS25E --project=next
import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

import { subirComCofre } from "./servico-com-cofre.ts";

// Somente na prova. Mesma compilação, relógio real, ID aleatório sem conta.
test.use({
  page: async ({ browser }, use) => {
    const service = await subirComCofre("start", crypto.randomUUID());
    const before = process.env.APP_ORIGEM ?? "";
    process.env.APP_ORIGEM = service.origem;
    const context = await browser.newContext({
      baseURL: service.origem,
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      viewport: { width: 1440, height: 900 },
    });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await use(page);
    } finally {
      await context.close();
      process.env.APP_ORIGEM = before;
      await service.parar();
    }
  },
});
test.beforeEach(async ({ casca }) => {
  test.setTimeout(90000);
  test.skip(casca !== "next", "As capturas, a central e a busca usam o serviço desta execução.");
});

const searchKey = async (page: Page) =>
  (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent))) ? "Meta+k" : "Control+k";
const captureKey = "Alt+Shift+KeyC";

test("a captura mantém o rascunho e escolhe o destino na mesma janela", async ({ page, app }) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  const capture = page.getByRole("dialog", { name: "Capturar", exact: true });
  const field = capture.getByLabel("O que você quer guardar?");
  const note = "Perguntar se a sala maior está livre para a oficina de sábado";
  await page.keyboard.press(captureKey);
  await field.fill(note);
  await page.keyboard.press(await searchKey(page));
  await expect(field).toHaveValue(note);
  await capture.getByRole("button", { name: "Escolher destino" }).click();
  await expect(capture.getByRole("button", { name: "Livro" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(field).toHaveValue(note);
  const choose = (name: string) => capture.getByRole("button", { name, exact: true }).click();
  await choose("Escolher destino");
  await choose("Livro");
  const title = capture.getByLabel("Título do livro");
  await title.fill("Um sábado de oficina");
  await choose("Destino: Livro");
  await choose("Tarefa");
  await choose("Destino: Tarefa");
  await choose("Livro");
  await expect(title).toHaveValue("Um sábado de oficina");
  await choose("Sem destino");
  await expect(field).toHaveValue(note);
  await choose("Salvar");
  await expect(capture).toHaveCount(0);
  await page.keyboard.press(captureKey);
  await field.fill("Medir as estantes");
  await page.keyboard.press("Control+Enter");
  await expect(capture).toHaveCount(0);
  await page.goto(ENDERECOS.capturas);
  const pending = page.getByRole("region", { name: "Pendentes" });
  await expect(pending.getByText(note)).toBeVisible();
  await expect(pending.getByText("Medir as estantes")).toBeVisible();

  const links = page.locator(".capturas-destinos a");
  await expect(links).toHaveCount(5);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-mc-theme", t);
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    }, tema);
    await capturarParaAprovacao(
      page,
      { ticket: "MS-25", titulo: "Capturas", tela: "capturas", estado: "fim", tema, largura: 390 },
      {
        diretorio: fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url)),
        fullPage: false,
      },
    );
    const free = await links.evaluateAll((nodes) =>
      nodes.map((node) => {
        const b = node.getBoundingClientRect();
        return [0.05, 0.5, 0.95].every((p) =>
          node.contains(document.elementFromPoint(b.left + p * b.width, b.top + b.height / 2)),
        );
      }),
    );
    expect.soft(free).toEqual([true, true, true, true, true]);
  }
});
