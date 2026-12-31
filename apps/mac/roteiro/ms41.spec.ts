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
      await page.waitForTimeout(580);
      await page.evaluate(({solid,t})=>{const r=document.documentElement;r.toggleAttribute("data-mc-sem-transparencia",solid);r.dataset.mcTheme=t;},{solid:id.includes("solido"),t:tema});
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
      if(tela==="painel"){
        const colors=await page.evaluate(()=>{
          const root=document.documentElement;
          const el=document.createElement('div');
          el.style.cssText='position:fixed;top:-100px;color:var(--mc-texto-apoio);background-color:var(--mc-acao-horizonte);border:1px solid var(--mc-controle-contorno)';
          document.body.appendChild(el);
          const sample=()=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor,getComputedStyle(el).borderColor,getComputedStyle(document.querySelector(".estrutura .menu")!).backdropFilter];
          root.removeAttribute("data-mc-sem-transparencia");
          root.removeAttribute("data-mc-vidro");
          const site=sample();
          root.setAttribute('data-mc-vidro','');
          const current=sample();
          root.toggleAttribute('data-mc-sem-transparencia',true);
          const account=sample();
          root.toggleAttribute('data-mc-sem-transparencia',false);
          root.setAttribute('data-mc-vidro','solido');
          const osOff=sample();
          root.setAttribute('data-mc-vidro','');
          el.remove();
          return {site,current,account,osOff};
        });
        await import("node:fs").then(fs=>fs.appendFileSync(resolve(process.cwd(),"../../test-results/fidelidade/ms41medidas.txt"),JSON.stringify({nome,tema,...colors})+'\n'));
        expect(colors.current[0]).not.toBe(colors.site[0]);
        expect(colors.current[1]).toBe(tema==="claro"?"rgb(35, 57, 154)":"rgb(186, 202, 255)");
        expect(colors.account).toEqual(colors.osOff);
        expect(colors.account[3]).toBe("none");
        expect(colors.account.slice(0,3)).toEqual(colors.site.slice(0,3));
      }
      await foto(tela);
      await page.evaluate(()=>document.documentElement.toggleAttribute("data-mc-sem-transparencia",true));
      await foto(tela+"-solido");
      await page.evaluate(()=>document.documentElement.toggleAttribute("data-mc-sem-transparencia",false));
    }
  });
}
