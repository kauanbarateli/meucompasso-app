/** Prova da revisão: que bloco do Painel muda de altura quando a leitura do dia chega. */
import { expect, test } from "./casca.ts";

for (const largura of [320, 375, 1440]) {
  test(`R6 altura dos blocos ao abrir · ${largura}`, async ({ page, app, casca }) => {
    test.skip(casca !== "next", "Usa a rede da casca web.");
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    let soltar = () => {};
    const preso = new Promise<void>((pronto) => {
      soltar = pronto;
    });
    await page.route("**/api/v1/consultas/tarefasDoSeuDia*", async (rota) => {
      await preso;
      await rota.continue().catch(() => {});
    });
    const medir = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("[data-bloco]")].map(
          (b) =>
            `${b.getAttribute("data-bloco")}:${Math.round(b.getBoundingClientRect().height)}@${Math.round(b.getBoundingClientRect().y)}`,
        ),
      );
    await page.reload();
    await expect(page.getByText("Carregando prioridades…").first()).toBeAttached();
    await page.waitForTimeout(2500);
    const antes = await medir();
    soltar();
    await expect(page.getByText("Carregando prioridades…")).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await medir()).toEqual(antes);
  });
}
