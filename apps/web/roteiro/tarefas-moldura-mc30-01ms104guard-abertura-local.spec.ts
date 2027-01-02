// capturas: mc30-01ms104guard --project=memoria --project=safari --data-de-hoje
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";

// Entrada real, inclusive a montagem do executor. Só o retorno da ponte é simulado.
const origin = "https://abertura.invalid";
const files = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const result = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    build: { write: false },
    logLevel: "error",
  });
  for (const chunk of Array.isArray(result) ? result : [result]) {
    if (!("output" in chunk)) continue;
    for (const item of chunk.output)
      files.set(`/${item.fileName}`, item.type === "chunk" ? item.code : Buffer.from(item.source));
  }
});

for (const [code, text] of [
  ["chave_perdida", "A chave que abre os dados deste Mac não foi encontrada."],
  ["banco_ilegivel", "Não foi possível ler os dados deste Mac."],
  ["versao_mais_nova", "Atualize o app para abrir estes dados."],
] as const) {
  test(`Abertura local · ${code} interrompe a leitura sem escrever`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 900, height: 600 });
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const body = files.get(url.pathname);
      if (url.origin !== origin || !body) {
        errors.push(url.pathname);
        return route.abort();
      }
      const contentType = url.pathname.endsWith(".html")
        ? "text/html; charset=utf-8"
        : url.pathname.endsWith(".css")
          ? "text/css"
          : url.pathname.endsWith(".svg")
            ? "image/svg+xml"
            : "application/javascript";
      return route.fulfill({ body, contentType });
    });
    await page.addInitScript((code) => {
      const actions: string[] = [];
      const ponte = {
        async postMessage(message: { action: string }) {
          actions.push(message.action);
          return { contract: "ponte-mac/v1", ok: false, error: { code, message: "Aviso interno" } };
        },
      };
      Object.assign(window, { actions, webkit: { messageHandlers: { ponte } } });
    }, code);
    await page.goto(`${origin}/index.html`);
    await expect(page.getByRole("alert")).toContainText(text);
    await expect(page.locator("button, a, nav")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Aviso interno");
    if (process.env.CAPTURAS) {
      for (const theme of ["claro", "grafite"]) {
        await page.evaluate((theme) => {
          document.documentElement.dataset.mcTheme = theme;
        }, theme);
        await page.screenshot({
          path: `../../test-results/fidelidade/abertura/${code}-${theme}.png`,
          animations: "disabled",
        });
      }
    }
    // A primeira leitura pode falhar antes de a janela consultar o estado das cópias.
    // Nenhuma das duas leituras autoriza outra ação quando o banco não abre.
    const actions: string[] = await page.evaluate(() => Reflect.get(window, "actions"));
    expect(actions).toContain("motorLer");
    expect(actions.filter((action) => !["motorLer", "estado"].includes(action))).toEqual([]);
    expect(errors).toEqual([]);
  });
}
