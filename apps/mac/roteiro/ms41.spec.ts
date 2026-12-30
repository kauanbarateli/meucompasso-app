import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
for(const tema of ["claro","grafite"] as const) {
  test("estado sem conta e com conta · medidas "+tema, async({ page }, info) => {
    test.setTimeout(80000);
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark",reducedMotion:"reduce"});
    await page.setViewportSize({width:1280,height:782});
    const nome=info.project.name==="mac-casca"?"webkit":"chromium";
    async function foto(id:string) {
      await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/"+nome+"/"+id+"-"+tema+".png"),animations:"disabled",caret:"hide"});
    }
    for(const tela of ["entrada","painel","janela"]){
      if(tela==="entrada"){
        await page.goto("/?acesso=entrada");
        await expect(page.locator(".moldura-principal")).toBeVisible();
      } else if(tela==="painel"){
        await page.goto("/");
        await expect(page.getByText("Nenhuma tarefa para hoje.").first()).toBeVisible();
        await page.getByRole("button",{name:"Abrir menu",exact:true}).click();
        await expect(page.locator(".navegador-filtro input")).toBeVisible();
      } else {
        await page.keyboard.press("Escape");
        await page.getByRole("button",{name:"Adicionar tarefa"}).first().click();
        await expect(page.locator("option[value=amanha]").first()).toBeAttached();
      }
      await page.evaluate((t)=>{
        const r=document.documentElement;
        r.dataset.mcTheme=t;
        r.toggleAttribute("data-mc-vidro",true);
      },tema);
      await page.evaluate(()=>document.fonts.ready);
      await foto(tela);
      await page.evaluate(()=>document.documentElement.toggleAttribute("data-mc-sem-transparencia",true));
      await foto(tela+"-solido");
      await page.evaluate(()=>document.documentElement.toggleAttribute("data-mc-sem-transparencia",false));
    }
  });
}
