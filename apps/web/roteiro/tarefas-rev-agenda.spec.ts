import { expect, test } from "./casca.ts";

test("rev A1 o endereço da página e o que o Playwright guardou", async ({ page, app }, info) => {
  await app.abrir("America/Sao_Paulo");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("region", { name: "Grade semanal" })).toBeVisible();
  const guardado = new URL(page.url()).search;
  const real: string[] = [await page.evaluate(() => location.search)];
  const depois = new URL(page.url()).search;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(100);
    real.push(await page.evaluate(() => location.search));
  }
  // Falha de propósito só quando os dois discordam, para o relatório dizer quem estava certo.
  const caso = JSON.stringify({ guardado, depois, real: [...new Set(real)] });
  expect(guardado, `rev ${info.repeatEachIndex} ${caso}`).toMatch(/^\?semana=/);
});
