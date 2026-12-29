/** Reabre a entrada e conta quantas vezes um pedido fica preso. A falha é de propósito. */
import { expect, test } from "./casca.ts";

for (const [nome, modo] of [["mudando a largura", "largura"], ["sem mudar nada", "igual"], ["recarregando", "recarga"]] as const)
  test(`reabrir a entrada ${nome}`, async ({ browser, baseURL, casca }) => {
    test.skip(casca !== "next", "São do site.");
    test.setTimeout(240_000);
    const linhas: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const contexto = await browser.newContext({ ...(baseURL && { baseURL }), viewport: { width: 1440, height: 844 } });
      const page = await contexto.newPage();
      const abertos = new Map<unknown, string>();
      page.on("request", (r) => abertos.set(r, `${new URL(r.url()).pathname}`));
      page.on("requestfinished", (r) => abertos.delete(r));
      page.on("requestfailed", (r) => abertos.delete(r));
      await page.goto("/entrar");
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      if (modo === "largura") await page.setViewportSize({ width: 390, height: 844 });
      const t = Date.now();
      const ida = await (modo === "recarga" ? page.reload({ timeout: 12_000 }) : page.goto("/entrar", { timeout: 12_000 })).then(() => "ok", () => "PRESO");
      const ms = Date.now() - t;
      const img = await page.evaluate(() => [...document.images].map((x) => `${new URL(x.src).pathname}:${x.complete}:${x.naturalWidth}`).join(",")).catch(() => "?");
      linhas.push(`${ida} ${ms}ms${ida === "ok" ? "" : ` [${[...abertos.values()].join(",")}] img ${img}`}`);
      await contexto.close();
    }
    throw new Error(`DIAGNOSTICO ${linhas.join(" | ")}`);
  });
