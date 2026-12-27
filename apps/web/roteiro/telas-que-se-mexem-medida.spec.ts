/** Medida temporária dos elementos do cabeçalho durante a primeira pintura. */
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Mede a pintura do serviço.");
for (const [nome, endereco, cabecalho] of [
  ["Finanças", "/financas", ".financas-cabecalho"],
  ["Hábitos", "/habitos", ".habitos-cabecalho"],
  ["Notas", "/notas", ".notas-topo"],
] as const) {
  for (const largura of [320, 375, 1440]) {
    test(`mede por dentro ${nome} ${largura}`, async ({ page, app }) => {
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      await page.goto(endereco);
      let liberarCodigo = () => {};
      let liberarConsultas = () => {};
      let pedidos = 0;
      const codigo = new Promise<void>((resolver) => {
        liberarCodigo = resolver;
      });
      const consultas = new Promise<void>((resolver) => {
        liberarConsultas = resolver;
      });
      await page.route("**/_next/static/**/*.js", async (rota) => {
        await codigo;
        await rota.continue().catch(() => {});
      });
      await page.route("**/api/v1/consultas/**", async (rota) => {
        pedidos++;
        await consultas;
        await rota.continue().catch(() => {});
      });
      try {
        await page.reload({ waitUntil: "commit" });
        const botao = page.locator("main button").first();
        await expect(botao).toBeVisible();
        const retrato = () =>
          page.evaluate((seletor) => {
            const cabeca = document.querySelector(seletor);
            const botao = document.querySelector("main button");
            const dimensoes = (item: Element) => {
              const ret = item.getBoundingClientRect();
              return {
                tag: item.tagName,
                classe: item.getAttribute("class"),
                x: ret.x,
                y: ret.y,
                largura: ret.width,
                altura: ret.height,
              };
            };
            return {
              botao: botao && dimensoes(botao),
              cabecalho: cabeca && dimensoes(cabeca),
              filhos: cabeca ? Array.from(cabeca.children, dimensoes) : [],
            };
          }, cabecalho);
        const antes = await retrato();
        liberarCodigo();
        await expect.poll(() => pedidos).toBeGreaterThan(0);
        liberarConsultas();
        await expect.poll(async () => (await retrato()).filhos.length).toBeGreaterThan(0);
        await page.waitForTimeout(1500);
        const depois = await retrato();
        console.log(
          JSON.stringify({ medida: "cabecalho-por-dentro", nome, largura, antes, depois }),
        );
      } finally {
        liberarCodigo();
        liberarConsultas();
        await page.unrouteAll({ behavior: "wait" });
      }
    });
  }
}
