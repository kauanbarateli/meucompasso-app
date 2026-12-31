// capturas: mc30-01ms65celular --project=memoria
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const editor = (page: Page) => page.getByRole("dialog", { name: "Personalizar painel" });

async function createProfile(page: Page) {
  await button(page, "Personalizar painel").click();
  await button(page, "Novo perfil").click();
  await button(page, "Trabalho").click();
  await expect(editor(page).getByLabel("Nome do perfil")).toHaveValue("Trabalho");
}

async function capture(page: Page, name: string) {
  if (process.env.CAPTURAS !== "1") return;
  await page.screenshot({
    path: fileURLToPath(
      new URL(`../../../test-results/fidelidade/MS-65/${name}.png`, import.meta.url),
    ),
    animations: "disabled",
  });
}

test("organização alinhada em Claro e Grafite, arraste, botão e teclado", async ({ page, app }) => {
  await app.abrir();
  await createProfile(page);
  await page.evaluate(() => document.fonts.ready);
  const dialog = editor(page);
  const rows = dialog.locator(".perfis-blocos li");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 812 });
      await capture(page, `editor-${theme}-${width}`);
      expect(
        await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      // Os oito blocos de Trabalho cabem acima do rodapé nestas alturas.
      const body = dialog.locator(".perfis-corpo");
      const overflow = await body.evaluate((area) => area.scrollHeight - area.clientHeight);
      expect(overflow).toBeLessThanOrEqual(1);
      const positions = await rows.evaluateAll((list) =>
        list.map((row) => {
          const boxes = Array.from(row.querySelectorAll("strong,input,select,button"), (element) =>
            element.getBoundingClientRect(),
          );
          const centers = boxes.map((box) => box.y + box.height / 2);
          return {
            fits: row.scrollWidth <= row.clientWidth + 1,
            aligned: Math.max(...centers) - Math.min(...centers) < 3,
            apart: boxes.every(
              (box, index) => !index || box.left >= (boxes[index - 1]?.right ?? 0) + 2,
            ),
          };
        }),
      );
      expect(positions.length).toBeGreaterThan(1);
      for (const row of positions) expect(row).toEqual({ fits: true, aligned: true, apart: true });
    }
  }
  // Com uma janela mais baixa, o foco por teclado alcança o último bloco.
  await page.setViewportSize({ width: 390, height: 568 });
  const last = rows.last();
  const upLast = last.getByRole("button", { name: /^Subir / });
  await last.getByRole("combobox").focus();
  await page.keyboard.press("Tab");
  await expect(upLast).toBeFocused();
  await expect(upLast).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1440, height: 900 });
  const first = rows.first();
  const name = await first.locator("strong").innerText();
  await first.locator(".perfis-alca").dragTo(rows.nth(2));
  await expect(rows.nth(2).locator("strong")).toHaveText(name);
  const up = button(page, `Subir ${name}`);
  await up.click();
  await expect(rows.nth(1).locator("strong")).toHaveText(name);
  await up.press("Enter");
  await expect(first.locator("strong")).toHaveText(name);
  await expect(up).toBeFocused();
  await expect(dialog.getByRole("status")).toContainText("posição 1");
});

test("na troca, cancelar preserva o texto, salvar conserva a edição e descartar só desfaz o rascunho", async ({
  page,
  app,
}) => {
  await app.abrir();
  await createProfile(page);
  const name = editor(page).getByLabel("Nome do perfil");
  await name.fill("Ateliê");
  await button(page, "Trocar perfil").click();
  await capture(page, "troca");
  await button(page, "Cancelar").click();
  await expect(name).toHaveValue("Ateliê");
  await button(page, "Trocar perfil").click();
  await button(page, "Salvar").click();
  const list = page.getByRole("dialog", { name: "Perfis do painel" });
  await list.getByRole("button", { name: /Visão geral/ }).click();
  await button(page, "Escolher perfil: Visão geral").click();
  await list.getByRole("button", { name: /Ateliê/ }).click();
  await button(page, "Personalizar painel").click();
  await expect(name).toHaveValue("Ateliê");
  await name.fill("Rascunho");
  await button(page, "Trocar perfil").click();
  await button(page, "Descartar").click();
  await expect(list.getByText("Rascunho")).toHaveCount(0);
  await list.getByRole("button", { name: /Visão geral/ }).click();
  await expect(button(page, "Escolher perfil: Visão geral")).toBeVisible();
  await page.reload();
  await button(page, "Escolher perfil: Visão geral").click();
  await expect(list.getByRole("button", { name: /Ateliê/ })).toBeVisible();
});
