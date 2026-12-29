import { expect, test } from "@playwright/test";

for (const tema of ["light", "dark"] as const) {
  test(`panorama sem internet preserva a tarefa da cópia no tema ${tema}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.goto("/?semInternet=sim&validade=sim&hora=2026-03-16T14:00:00.000Z");
    const tarefa = page.locator(".tarefas-de-hoje").getByText("Tarefa guardada neste Mac");
    await expect(tarefa).toBeVisible();
    await expect(page.locator(".painel-topo")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1440, 390, 320, 1660]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(tarefa).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      if (width > 1000) {
        const aviso = await page.locator(".casca-situacao").boundingBox();
        const coluna = await page.locator(".painel-topo").boundingBox();
        expect(aviso?.x).toBe(coluna?.x);
        expect(aviso?.x).toBe(96);
      }
      if (process.env.CAPTURAS_PAINEL && (width === 1440 || width === 390)) {
        await page.screenshot({
          path: `${process.env.CAPTURAS_PAINEL}/${width}-${tema === "light" ? "claro" : "escuro"}-mac.png`,
          fullPage: true,
          animations: "disabled",
        });
      }
    }
  });
}
