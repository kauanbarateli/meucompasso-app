// capturas: mc30-01ms37p2curta --project=next
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, use, info) => {
    if (info.project.name !== "next" || process.env.CAPTURAS !== "1") return use(baseURL);
    const server = await subirComCofre("start", crypto.randomUUID());
    try {
      await use(server.origem);
    } finally {
      await server.parar();
    }
  },
});
test.beforeEach(async ({ page, app }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir("America/Sao_Paulo");
});
const after = false;
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const size = async (page: Page) => page.setViewportSize({ width: 1440, height: 900 });
const settle = async (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
async function shots(page: Page, screen: string, editor = false, lower = false) {
  const surface = test.info().project.name.startsWith("mac") ? "Mac" : "Site";
  const frames = [
    [320, 740],
    [390, 740],
    [900, 600],
  ];
  for (const theme of ["claro", "grafite"]) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: theme === "grafite" ? "dark" : "light",
    });
    await page.evaluate((t) => (document.documentElement.dataset.mcTheme = t), theme);
    for (const [width = 1440, height = 900] of frames) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        (bottom) =>
          window.scrollTo({
            top: bottom ? document.documentElement.scrollHeight : 0,
            behavior: "instant",
          }),
        lower,
      );
      if (editor)
        await page.locator("dialog[open]").evaluate((el) => {
          el.scrollTop = 0;
          for (const e of el.querySelectorAll("*")) e.scrollTop = 0;
        });
      await settle(page);
      const path = resolve(
        process.cwd(),
        "../../test-results/fidelidade/MS37B",
        surface,
        screen + "-" + theme + "-" + width + "x" + height + ".png",
      );
      if (process.env.CAPTURAS === "1") await page.screenshot({ path, animations: "disabled" });
      const delta = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (after) expect.soft(delta, screen).toBeLessThanOrEqual(0);
      if (editor) {
        const save = page
          .locator("dialog[open]")
          .getByRole("button", { name: "Salvar", exact: true });
        const measure = () =>
          save.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return {
              y: r.top,
              end: r.bottom,
              full: [r.left + 10, r.right - 10].every((x) =>
                [r.top + 2, r.bottom - 2].every((y) =>
                  el.contains(document.elementFromPoint(x, y)),
                ),
              ),
            };
          });
        const first = await measure();
        if (!first.full) {
          await save.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await settle(page);
          if (process.env.CAPTURAS === "1")
            await page.screenshot({
              path: path.replace(".png", "-fim.png"),
              animations: "disabled",
            });
        }
        const last = await measure();
        console.log(JSON.stringify({ screen, surface, width, height, theme, first, last }));
        if (after) {
          expect.soft(last.full, "Salvar inteiro").toBe(true);
          await save.click({ trial: true, timeout: 3000 });
        }
      }
    }
  }
  await size(page);
  await page.evaluate(() => window.scrollTo(0, 0));
}
test("01 Hábitos e ações ao editar", async ({ page, app }) => {
  await btn(page, "Novo hábito").click();
  const form = page.getByRole("dialog", { name: "Novo hábito" });
  await form.getByLabel("Nome do hábito").fill("Caminhar");
  await form.getByRole("radio", { name: "Dias da semana" }).check();
  for (const name of ["Segunda-feira", "Quarta-feira", "Sexta-feira"])
    await form.getByRole("checkbox", { name }).check();
  await app.enviando(() => form.getByRole("button", { name: "Salvar" }).click());
  await link(page, "Ver hábitos").click();
  await btn(page, "Caminhar: editar").waitFor();

  await btn(page, "Caminhar: editar").click();
  const editar = page.getByRole("dialog", { name: "Editar hábito" });
  await expect(editar.getByRole("checkbox", { name: "Quarta-feira" })).toBeChecked();
  await shots(page, "editar", true);
  for (const name of ["Segunda-feira", "Quarta-feira", "Sexta-feira"])
    await editar.getByRole("checkbox", { name }).uncheck();
  await editar.getByRole("button", { name: "Salvar" }).click();
  await expect(editar.getByRole("alert")).toHaveText("Escolha pelo menos um dia.");
  await shots(page, "erro", true);
  for (const name of ["Segunda-feira", "Quarta-feira", "Sexta-feira"])
    await editar.getByRole("checkbox", { name }).check();
  await page.keyboard.press("Escape");
  await expect(editar).toBeHidden();
});
