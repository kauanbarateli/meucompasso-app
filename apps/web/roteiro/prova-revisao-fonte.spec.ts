import { expect, test } from "./casca.ts";

// Medir dos dois lados da troca de fonte, com o arquivo realmente preso na rede.
for (const largura of [320, 390]) {
  for (const tema of ["light", "dark"] as const) {
    test(
      "a fonte não move o aviso nem a página em " + largura + " px · " + tema,
      async ({ page: primeira, app, casca, browser }) => {
        test.skip(casca !== "next", "A fonte está embutida no pacote local.");
        await app.abrir();
        const limpo = await browser.newContext({
          baseURL: new URL(primeira.url()).origin,
          storageState: await primeira.context().storageState(),
          viewport: { width: largura, height: 900 },
          colorScheme: tema,
        });
        const page = await limpo.newPage();
        let liberar = () => {};
        const espera = new Promise<void>((resolver) => {
          liberar = resolver;
        });
        let fontes = 0;
        await page.route("**/*", async (rota) => {
          if (rota.request().resourceType() === "font") {
            fontes++;
            await espera;
          }
          await rota.continue();
        });
        const medir = () =>
          page.evaluate(() => {
            const aviso = document.querySelector(".aviso-estreito")?.getBoundingClientRect();
            const topo = document.querySelector(".painel-cabecalho")?.getBoundingClientRect();
            if (!aviso || !topo) throw new Error("Falta o aviso ou o cabeçalho do Painel.");
            return { altura: aviso.height, fim: aviso.bottom, inicio: topo.top };
          });
        try {
          await page.goto("/", { waitUntil: "domcontentloaded" });
          await expect(
            page.getByRole("status").filter({ hasText: "Esta janela é estreita" }),
          ).toBeVisible();
          await expect(page.locator(".painel-cabecalho")).toBeVisible();
          await expect.poll(() => fontes).toBeGreaterThan(0);
          await page.waitForFunction(() => document.fonts.status === "loading");
          const antes = await medir();
          liberar();
          await page.evaluate(async () => {
            await document.fonts.ready;
            if (![...document.fonts].some((fonte) => fonte.status === "loaded"))
              throw new Error("Nenhuma fonte terminou de carregar.");
          });
          expect(await medir()).toEqual(antes);
        } finally {
          liberar();
          await page.unrouteAll({ behavior: "wait" });
          await limpo.close();
        }
      },
    );
  }
}
