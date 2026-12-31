// capturas: mc30-01ms44antes --project=next
import { expect, test } from "./casca.ts";
import { resolve } from "node:path";
const esperado = false;
for(const tema of ["claro","grafite"] as const) {
  for (const width of [390,1440]) test("Menu durante a abertura "+tema+" "+width, async({page,app})=>{
    await page.setViewportSize({width,height:width===390?844:900});
    await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark",reducedMotion:"reduce"});
    await app.abrir();
    const pronto = page.locator("html[data-vigia]");
    await expect(pronto).toBeAttached();
    const abrir = page.getByRole("button",{name:"Abrir menu",exact:true});
    const trava = Promise.withResolvers<void>();
    await page.route("**/_next/static/**/*.js", async (rota) => {
      await trava.promise;
      await rota.continue().catch(() => {});
    });
    try {
      await page.reload({waitUntil:"commit"});
      await expect(abrir).toBeVisible();
      await expect(pronto).toHaveCount(0);
      await abrir.click();
    } finally {
      trava.resolve();
    }
    await expect(pronto).toBeAttached();
    await page.waitForLoadState("load");
    await page.evaluate(()=>document.fonts.ready);
    const filtro = page.locator(".navegador-filtro input");
    if(esperado) await expect(filtro).toBeFocused();
    else await expect(filtro).toBeHidden();
    await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/menu-"+tema+"-"+width+".png"),animations:"disabled",caret:"hide"});
    if(!esperado) {
      await abrir.click();
      await expect(filtro).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(abrir).toBeFocused();
    await page.unrouteAll({behavior:"wait"});
  });
}
