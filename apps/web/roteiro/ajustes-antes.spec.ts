// capturas: mc30-01ms72antes --project=next --data-de-hoje
import { expect, test } from "./casca.ts";
test("Ajustes antes da lista de aparelhos", async ({page, app}) => {
  await app.abrir();
  await page.goto("/ajustes");
  await expect(page.getByRole("navigation",{name:"Seções de Ajustes"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Aparelhos conectados"})).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [390,900]) {
    await page.setViewportSize({width,height:width===390?844:600});
    for (const colorScheme of ["light","dark"] as const) {
      await page.emulateMedia({colorScheme,reducedMotion:"reduce"});
      const nome="site-"+(colorScheme==="dark"?"grafite":"claro")+"-"+width;
      await page.screenshot({path:"../../test-results/fidelidade/MS-72/"+nome+"-antes.png", scale:"css", animations:"disabled"});
    }
  }
});
