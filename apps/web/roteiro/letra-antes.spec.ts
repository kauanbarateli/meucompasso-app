/** A casca web pede a fonte variável no início e a reutiliza no desenho. */
import { setTimeout as esperar } from "node:timers/promises";
import { expect, test } from "./casca.ts";

test("a fonte chega perto do primeiro desenho e usa uma só cópia", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A casca local já leva a fonte no pacote.");
  await app.abrir();
  // Interceptar desliga o cache: a prova mede a primeira visita.
  await page.route("**/*", async (rota) => {
    if (["font", "script", "stylesheet"].includes(rota.request().resourceType()))
      await esperar(120);
    await rota.continue();
  });
  const pedidos: { tipo: string; url: string }[] = [];
  page.on("request", (pedido) => {
    if (pedido.resourceType() === "font")
      pedidos.push({ tipo: pedido.resourceType(), url: pedido.url() });
  });
  await page.reload();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const fontes = pedidos.filter((pedido) => pedido.tipo === "font");
  expect(fontes).toHaveLength(1);
  const previa = page.locator('link[rel="preload"][as="font"]');
  await expect(previa).toHaveCount(1);
  await expect(previa).toHaveAttribute("type", "font/woff2");
  await expect(previa).toHaveAttribute("crossorigin", "");
  const endereco = await previa.evaluate((link: HTMLLinkElement) => link.href);
  expect(fontes[0]?.url).toBe(endereco);
  await expect
    .poll(() =>
      page.evaluate(
        () => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  const tempos = await page.evaluate((url) => {
    const recurso = performance.getEntriesByName(url, "resource")[0] as
      | PerformanceResourceTiming
      | undefined;
    const pintura = performance.getEntriesByName("first-contentful-paint")[0];
    return { chegada: recurso?.responseEnd, pintura: pintura?.startTime };
  }, endereco);
  expect(tempos.chegada).toBeDefined();
  expect(tempos.pintura).toBeDefined();
  if (tempos.chegada === undefined || tempos.pintura === undefined)
    throw new Error("Falta a medida da chegada da fonte ou do primeiro desenho.");
  // A medida com atraso de 120 ms mostrou -64 ms em média, contra +138 ms na base.
  // A folga admite variações sem aceitar a regressão média da base.
  expect(tempos.chegada - tempos.pintura).toBeLessThanOrEqual(100);
  const aplicada = await page.evaluate(() => {
    const familia = getComputedStyle(document.documentElement).getPropertyValue("--mc-font");
    const nome = familia.split(",")[0]?.trim().replaceAll('"', "").replaceAll("'", "");
    return [...document.fonts].some((face) => face.family === nome && face.status === "loaded");
  });
  expect(aplicada).toBe(true);
  const temaPreservaFonte = await page.evaluate(() => {
    const raiz = document.documentElement;
    const temaAnterior = raiz.getAttribute("data-mc-theme");
    const classe = raiz.className;
    const familia = getComputedStyle(raiz).getPropertyValue("--mc-font");
    const preservada = ["claro", "grafite"].every((tema) => {
      raiz.setAttribute("data-mc-theme", tema);
      return (
        raiz.className === classe &&
        getComputedStyle(raiz).getPropertyValue("--mc-font") === familia
      );
    });
    if (temaAnterior === null) raiz.removeAttribute("data-mc-theme");
    else raiz.setAttribute("data-mc-theme", temaAnterior);
    return preservada;
  });
  expect(temaPreservaFonte).toBe(true);
});
