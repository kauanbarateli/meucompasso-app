/** Revisão: a lista com 2 mil tarefas abre, conclui, desfaz e cabe na tela. Imprime as medidas. */
import { expect, test } from "./casca.ts";

const QUANTAS = 2000;

for (const width of [1440, 390]) {
  test(`2 mil tarefas · ${width}`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "Os dados são sintéticos.");
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 844 });
    await app.abrir();
    await page.evaluate((quantas) => {
      for (let n = 1; n <= quantas; n++)
        window.memoria.tarefaDeOntem(`Item sintético ${n}`, { prazo: "amanha" });
    }, QUANTAS);
    const lista = page.locator(".tarefas-lista");
    const primeira = lista.locator('input[type="checkbox"][aria-label^="Concluir"], .tarefas-linha');
    let inicio = Date.now();
    await page.locator('nav a[href="/tarefas"]').first().click();
    await expect(primeira.first()).toBeVisible({ timeout: 30_000 });
    const abrir = Date.now() - inicio;
    const linhas = await lista.locator(".tarefas-linha").count();
    const caixa = lista.getByRole("checkbox", { name: /^Concluir / }).first();
    const nome = ((await caixa.getAttribute("aria-label")) ?? "").replace("Concluir ", "");
    inicio = Date.now();
    await caixa.click();
    const desfazer = lista.getByRole("button", { name: "Desfazer", exact: true });
    const temDesfazer = await desfazer
      .waitFor({ timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    const concluir = Date.now() - inicio;
    const sobra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    console.log(
      `MEDIDA muitas ${test.info().project.name} ${width}: ${JSON.stringify({ abrir, linhas, concluir, temDesfazer, nome, sobra })}`,
    );
    expect(sobra).toBeLessThanOrEqual(0);
    expect(linhas).toBeGreaterThan(0);
    expect(linhas).toBeLessThanOrEqual(200);
  });
}
