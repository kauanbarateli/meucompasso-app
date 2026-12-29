/** Prova da revisão: que leitura move os blocos do Painel, segurada sozinha e com todas juntas. */
import { expect, test } from "./casca.ts";

const casos = {
  dia: /\/api\/v1\/consultas\/tarefasDoSeuDia/,
  livro: /\/api\/v1\/consultas\/leituraAtual/,
  todas: /\/api\/v1\/consultas\//,
};
for (const [nome, rota] of Object.entries(casos))
  for (const largura of [320, 375, 1440]) {
    test(`R6 posição dos blocos segurando ${nome} · ${largura}`, async ({ page, app, casca }) => {
      test.skip(casca !== "next", "Usa a rede da casca web.");
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      let soltar = () => {};
      const preso = new Promise<void>((pronto) => {
        soltar = pronto;
      });
      let presas = 0;
      await page.route(rota, async (pedido) => {
        presas += 1;
        await preso;
        await pedido.continue().catch(() => {});
      });
      const medir = () =>
        page.evaluate(() =>
          [...document.querySelectorAll(".painel [data-bloco], .panorama .biblioteca-painel")].map((b) => {
            const c = b.getBoundingClientRect();
            return `${b.getAttribute("data-bloco") ?? "livro"}:${Math.round(c.height)}@${Math.round(c.y + scrollY)}`;
          }),
        );
      await page.reload();
      await expect.poll(() => presas).toBeGreaterThan(0);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(2000);
      const antes = await medir();
      expect(antes.length).toBeGreaterThan(0);
      soltar();
      await expect(page.locator(".painel .esqueleto")).toHaveCount(0);
      await page.waitForTimeout(1000);
      expect((await medir()).join(" ")).toBe(antes.join(" "));
    });
  }
