/** Sonda temporária: quando a letra é pedida e chega, em relação ao primeiro desenho. */
import { expect, test } from "./casca.ts";

test("mede a chegada da letra", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A letra vem do serviço.");
  await app.abrir();
  await page.route("**/_next/static/**", async (rota) => {
    await new Promise((pronto) => setTimeout(pronto, 120));
    await rota.continue();
  });
  for (const tela of ["/", "/financas", "/habitos"]) {
    await page.goto(tela);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(700);
    const medida = await page.evaluate(() => {
      const letras = performance
        .getEntriesByType("resource")
        .filter((um) => um.name.includes(".woff2")) as PerformanceResourceTiming[];
      const pintura = performance.getEntriesByName("first-contentful-paint")[0];
      return {
        pintura: Math.round(pintura?.startTime ?? -1),
        pedida: Math.round(letras[0]?.startTime ?? -1),
        chegou: Math.round(letras[0]?.responseEnd ?? -1),
        vezes: letras.length,
      };
    });
    console.info(JSON.stringify({ letra: tela, ...medida }));
    expect(medida.vezes).toBeGreaterThan(0);
  }
  await page.unrouteAll({ behavior: "wait" });
});
