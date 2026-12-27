import { expect, test } from "./casca.ts";

test("sonda 3: o que empurra o Painel ao abrir", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Única sintética");
  await page.addInitScript(() => {
    const lista: string[] = [];
    (window as unknown as { pulos: string[] }).pulos = lista;
    const nome = (no: Node | null) => {
      const e = no instanceof Element ? no : no?.parentElement;
      return e ? `${e.tagName.toLowerCase()}.${String(e.className).replace(/\s+/g, ".").slice(0, 50)}` : "?";
    };
    new PerformanceObserver((entradas) => {
      for (const bruta of entradas.getEntries()) {
        const e = bruta as unknown as {
          startTime: number;
          sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[];
        };
        for (const s of e.sources)
          lista.push(
            `+${Math.round(e.startTime)} ${nome(s.node)} y${Math.round(s.previousRect.y)}>${Math.round(s.currentRect.y)} h${Math.round(s.previousRect.height)}>${Math.round(s.currentRect.height)}`,
          );
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.reload();
  await page.waitForTimeout(200);
  const alturas = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll("main > *, main section, .painel-cabecalho, [role=status], [role=alert]")]
        .map((e) => {
          const r = e.getBoundingClientRect();
          return `${e.tagName.toLowerCase()}.${String(e.className).split(/\s+/)[0]}:${Math.round(r.y)}/${Math.round(r.height)}`;
        })
        .slice(0, 16)
        .join(" "),
    );
  const antes = await alturas();
  await page.waitForTimeout(2_500);
  const depois = await alturas();
  const pulos = await page.evaluate(() => (window as unknown as { pulos: string[] }).pulos);
  expect(`PULOS [${pulos.slice(0, 8).join("; ")}] ANTES ${antes} DEPOIS ${depois}`).toBe("SONDA");
});
