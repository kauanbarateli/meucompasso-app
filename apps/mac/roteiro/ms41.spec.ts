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
        const results=await page.evaluate(async ()=>{
          const root=document.documentElement;
          const checks=["(prefers-reduced-transparency: reduce)", "(prefers-contrast: more)", "(forced-colors: active)", "(not (prefers-reduced-transparency: reduce)) and (not (prefers-contrast: more)) and (not (forced-colors: active))"];
          const media=Object.fromEntries(checks.map(v=>[v,matchMedia(v).matches]));
          const styles=[...document.styleSheets].flatMap(s=>Array.from(s.cssRules,r=>r.cssText)).filter(r=>r.includes('data-mc-vidro')).map(s=>s.slice(0,530));
          const el=document.createElement('div');
          el.style.cssText='position:fixed;top:-100px;color:var(--mc-texto-apoio);background-color:var(--mc-acao-horizonte);border:1px solid var(--mc-controle-contorno)';
          document.body.appendChild(el);
          const sample=()=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor,getComputedStyle(el).borderColor];
          const current=sample();
          root.toggleAttribute('data-mc-sem-transparencia',true);
          const solid=sample();
          root.toggleAttribute('data-mc-sem-transparencia',false);
          const sheet=new CSSStyleSheet();
          sheet.replaceSync(':root[data-mc-vidro]:not([data-mc-sem-transparencia]) { --mc-texto-apoio:color-mix(in srgb, var(--mc-texto-menu) 93%, var(--mc-superficie-painel)); --mc-acao-horizonte:light-dark(#23399a, #bacaff); --mc-controle-contorno: color-mix(in srgb, var(--mc-texto-menu) 74%,var(--mc-superficie-painel)); }');
          const prev=document.adoptedStyleSheets;
          document.adoptedStyleSheets=[...prev,sheet];
          const direct=sample();
          document.adoptedStyleSheets=prev;
          el.remove();
          return {media,styles,current,solid,direct};
        });
        await import("node:fs").then(fs=>fs.appendFileSync(resolve(process.cwd(),"../../test-results/fidelidade/ms41medidas.txt"),JSON.stringify({nome,tema,...results})+'\n'));
      }
      await foto(tela);
      await page.evaluate(()=>document.documentElement.toggleAttribute("data-mc-sem-transparencia",true));
      await foto(tela+"-solido");
      await page.evaluate(()=>document.documentElement.toggleAttribute("data-mc-sem-transparencia",false));
    }
  });
}
