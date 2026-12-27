import { expect, test } from "./casca.ts";

test("o mesmo sino abre a Central em cada tela sem cortar o cabeçalho estreito", async ({
  page,
  app,
}) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  for (const nome of [
    "Painel",
    "Tarefas",
    "Agenda",
    "Projetos",
    "Hábitos",
    "Estudos",
    "Notas",
    "Finanças",
    "Biblioteca",
    "Drive",
  ]) {
    await page.locator("aside.menu").getByRole("link", { name: nome, exact: true }).click();
    const sino = page.locator(".avisos-sino");
    await expect(sino, nome).toHaveCount(1);
    await expect(sino, nome).toBeVisible();
    await expect(sino, nome).toHaveAccessibleName(/^Avisos(?:,|$)/);
    const caixa = await sino.boundingBox();
    if (!caixa) throw new Error(`${nome}: sino sem caixa visível.`);
    expect(caixa.width).toBe(40);
    expect(caixa.height).toBe(40);
    expect(caixa.x).toBeGreaterThanOrEqual(0);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(320);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      nome,
    ).toBeLessThanOrEqual(320);
    await sino.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Central de avisos" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sino).toBeFocused();
  }
});
