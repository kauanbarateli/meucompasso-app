// capturas: mc30-01e --project=next --project=next-safari
/** Entrada e documentos nos dois temas, cada foto em contexto novo, e o diagnóstico de reabrir a entrada. */
import { fileURLToPath } from "node:url";
import { expect, test } from "./casca.ts";

const PASTA = fileURLToPath(new URL("../../../test-results/fidelidade/ENTRADA/", import.meta.url));
for (const [tema, sistema] of [["claro", "light"], ["escuro", "dark"]] as const)
  for (const rota of ["entrar", "criar-conta", "recuperar-senha", "privacidade", "termos"])
    for (const width of [1440, 390])
      test(`foto ${rota} ${tema} ${width}`, async ({ browser, baseURL, casca }) => {
        test.skip(casca !== "next", "São do site.");
        test.setTimeout(60_000);
        const contexto = await browser.newContext({
          ...(baseURL && { baseURL }),
          colorScheme: sistema,
          reducedMotion: "reduce",
          viewport: { width, height: width === 390 ? 844 : 900 },
        });
        const page = await contexto.newPage();
        await page.goto(`/${rota}`);
        await expect(page.locator("h1").first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${PASTA}${test.info().project.name}/${rota}-${tema}-${width}.png`, animations: "disabled" });
        await contexto.close();
      });
test("diagnóstico de reabrir a entrada", async ({ page, casca }) => {
  test.skip(casca !== "next", "São do site.");
  test.setTimeout(120_000);
  const t0 = Date.now();
  const linhas: string[] = [];
  const abertos = new Map<unknown, string>();
  page.on("request", (r) => abertos.set(r, `${r.method()} ${new URL(r.url()).pathname}`));
  page.on("requestfinished", (r) => abertos.delete(r));
  page.on("requestfailed", (r) => abertos.delete(r));
  page.on("framenavigated", (f) => f === page.mainFrame() && linhas.push(`${Date.now() - t0} nav ${new URL(f.url()).pathname}`));
  for (const width of [1440, 390, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const ida = await page.goto("/entrar", { timeout: 20_000 }).then((r) => `HTTP ${r?.status()}`, (e) => `ERRO ${String(e).slice(0, 160)}`);
    linhas.push(`${Date.now() - t0} goto ${width} ${ida}`);
    const quieta = await page.waitForLoadState("networkidle", { timeout: 15_000 }).then(() => "sim", () => "não");
    linhas.push(`${Date.now() - t0} rede quieta ${quieta} pendentes [${[...abertos.values()].join(", ")}] título ${await page.locator("h1").first().textContent({ timeout: 3000 }).catch(() => "nenhum")}`);
  }
  throw new Error(`DIAGNOSTICO ${linhas.join(" | ")}`);
});
