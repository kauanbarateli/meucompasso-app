import { expect, test } from "./casca.ts";

test("altura 3", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Única sintética");
  await page.reload();
  const foto = () =>
    page.evaluate(() => {
      const w = window as unknown as { marcas?: WeakMap<Element, number>; vez?: number };
      const primeira = !w.marcas;
      w.marcas ??= new WeakMap();
      const mudou: string[] = [];
      for (const e of document.querySelectorAll("main *")) {
        const r = e.getBoundingClientRect();
        if (r.y > 520 || r.height === 0) continue;
        const antes = w.marcas.get(e);
        const h = Math.round(r.height);
        w.marcas.set(e, h);
        if (primeira || antes === h) continue;
        const filhoMudou = [...e.children].some((f) => {
          const a = w.marcas?.get(f);
          const fh = Math.round(f.getBoundingClientRect().height);
          return a === undefined ? fh > 0 : a !== fh;
        });
        if (!filhoMudou || antes === undefined)
          mudou.push(
            `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 22)} ${antes ?? "novo"}>${h} "${(e.textContent ?? "").trim().slice(0, 24)}"`,
          );
      }
      return mudou;
    });
  await expect(page.locator("main")).toBeVisible();
  await foto();
  const tudo: string[] = [];
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(60);
    for (const m of await foto()) if (!tudo.includes(m)) tudo.push(m);
  }
  expect(tudo.slice(3 * 4, 3 * 4 + 4).join("|") || "nada").toBe("S");
});
