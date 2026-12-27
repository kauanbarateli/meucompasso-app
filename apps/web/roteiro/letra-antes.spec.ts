/** A casca web pede a fonte variável no início e a reutiliza no desenho. */
import { expect, test } from "./casca.ts";

test("pede a fonte antes do código e usa uma só cópia", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A casca local já leva a fonte no pacote.");
  await app.abrir();
  // Interceptar desliga o cache: a prova mede a primeira visita.
  await page.route("**/*", (rota) => rota.continue());
  const pedidos: { tipo: string; url: string }[] = [];
  page.on("request", (pedido) => {
    if (pedido.resourceType() === "font" || pedido.resourceType() === "script")
      pedidos.push({ tipo: pedido.resourceType(), url: pedido.url() });
  });
  await page.reload();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const fontes = pedidos.filter((pedido) => pedido.tipo === "font");
  expect(fontes).toHaveLength(1);
  const indiceDaFonte = pedidos.findIndex((pedido) => pedido.tipo === "font");
  const indiceDoCodigo = pedidos.findIndex((pedido) => pedido.tipo === "script");
  expect(indiceDoCodigo).toBeGreaterThanOrEqual(0);
  expect(indiceDaFonte).toBeLessThan(indiceDoCodigo);
  const previa = page.locator('link[rel="preload"][as="font"]');
  await expect(previa).toHaveCount(1);
  await expect(previa).toHaveAttribute("type", "font/woff2");
  await expect(previa).toHaveAttribute("crossorigin", "");
  const endereco = await previa.evaluate((link: HTMLLinkElement) => link.href);
  expect(fontes[0]?.url).toBe(endereco);
  const aplicada = await page.evaluate(() => {
    const familia = getComputedStyle(document.documentElement).getPropertyValue("--mc-font");
    const nome = familia.split(",")[0]?.trim().replaceAll('"', "").replaceAll("'", "");
    return [...document.fonts].some((face) => face.family === nome && face.status === "loaded");
  });
  expect(aplicada).toBe(true);
});
