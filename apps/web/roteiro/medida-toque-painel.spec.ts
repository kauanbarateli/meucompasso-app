/** Sonda temporária: o que muda dentro do cabeçalho do Painel. */
import { expect, test } from "./casca.ts";

test("mede por dentro o cabeçalho do Painel", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A primeira pintura vem do serviço web.");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.addInitScript(() => {
    const pagina = window as Window & { __dentro?: unknown[] };
    const quadros: unknown[] = [];
    pagina.__dentro = quadros;
    let anterior = "";
    const medir = (instante: number) => {
      const topo = document.querySelector(".painel-cabecalho");
      if (topo) {
        const partes = [topo, ...topo.querySelectorAll("*")].map((um) => {
          const { top, height, width } = um.getBoundingClientRect();
          return [
            `${um.tagName}.${um.getAttribute("class") ?? ""}`.slice(0, 40),
            Math.round(top),
            Math.round(height),
            Math.round(width),
            um.children.length ? "" : (um.textContent ?? "").slice(0, 60),
          ];
        });
        const agora = JSON.stringify(partes);
        if (agora !== anterior && quadros.length < 6) {
          anterior = agora;
          quadros.push({
            instante: Math.round(instante),
            fontes: document.fonts.status,
            dm: document.fonts.check('16px "DM Sans"'),
            partes,
          });
        }
      }
      requestAnimationFrame(medir);
    };
    requestAnimationFrame(medir);
  });
  await app.abrir();
  await page.waitForTimeout(2500);
  const quadros = await page.evaluate(() => (window as Window & { __dentro?: unknown[] }).__dentro ?? []);
  expect(quadros.length, `Medidas do Painel: ${JSON.stringify({ quadros })}`).toBeLessThanOrEqual(1);
});
