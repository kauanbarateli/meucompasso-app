// capturas: mc30-01ms66contasite --project=next
import { expect, test } from "./casca.ts";
import { abrirDestino } from "./abrir-destino.ts";
import type { Page } from "@playwright/test";
import { resolve } from "node:path";

import { subirComCofre } from "./servico-com-cofre.ts";
test.use({baseURL:async({baseURL},use,info)=>{
 if(info.project.name!=="next")return use(baseURL);
 const server=await subirComCofre("start",crypto.randomUUID());
 const anterior=process.env.APP_ORIGEM;
 process.env.APP_ORIGEM=server.origem;
 try {await use(server.origem);} finally {process.env.APP_ORIGEM=anterior; await server.parar();}
}});
test.setTimeout(210000);
const measurements:unknown[]=[];
test.beforeEach(async ({page,casca})=>{
 if(casca==="next")await page.clock.setFixedTime(new Date());
 await page.emulateMedia({reducedMotion:"reduce"});
 await page.setViewportSize({width:1440,height:900});
});
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(measurements),contentType:"text/plain"});});
function record(data:unknown){measurements.push(data);if(test.info().project.name.startsWith("mac-"))console.log("MEDIDAS "+JSON.stringify(data));}
async function shots(page:Page,id:string){
 await page.mouse.move(1,1);
 await page.waitForTimeout(330);
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:width===390?844:900});
  for(const theme of ["claro","grafite"]){
   await page.emulateMedia({colorScheme:theme==="claro"?"light":"dark",reducedMotion:"reduce"});
   const name=[id,theme,width].join("-");
   const data=await page.evaluate(async theme=>{
    document.documentElement.setAttribute("data-mc-theme",theme);
    await document.fonts.ready;
    for(const el of document.querySelectorAll(".conteudo,main,.ajustes,.estrutura,.dialogo-corpo"))el.scrollTop=0;
    window.scrollTo(0,0);
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const root=document.querySelector<HTMLElement>("dialog[open]")??document.querySelector<HTMLElement>("#conteudo")??document.body;
    const tokens:string[]=[];
    const tree=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const clipped:string[]=[];
    while(tree.nextNode()){
      const n=tree.currentNode;
      const parent=n.parentElement;
      if(parent?.closest("details:not([open])")&&!parent.closest("summary")) continue;
      if(!n.textContent?.trim()||!parent||parent.closest("svg,script,style,[hidden],select,template")||getComputedStyle(parent).visibility==="hidden")continue;
      const range=document.createRange();range.selectNode(n);
      const b=range.getBoundingClientRect();
      if(b.width<1||b.height<1||b.right<0||b.left>=innerWidth||parent.closest(".sr-only,.so-leitor,.leitor,.visualmente-oculto,[inert]:not(dialog *)")||parent.getBoundingClientRect().width<=1)continue;
      if(b.left< -1||b.right>innerWidth+1)clipped.push(n.textContent.trim().slice(0,34));
      tokens.push(n.textContent.trim());
    }
    const overflows=[...root.querySelectorAll("button, h1,h2,h3,.bloco-cabecalho, .ajustes-destino, p, label")]
      .filter(e=>e.clientWidth>4 && e.scrollWidth-e.clientWidth>2 && getComputedStyle(e).overflowX==="hidden").map(e=>e.textContent?.slice(0,25));
    const buttons=[...root.querySelectorAll("button")].filter(b=>/^(Cancelar|Excluir curso)$/.test(b.innerText));
    const gap=buttons.length===2?Math.round(Math.max(buttons[1]!.getBoundingClientRect().left-buttons[0]!.getBoundingClientRect().right,buttons[1]!.getBoundingClientRect().top-buttons[0]!.getBoundingClientRect().bottom)):null;
    const title=root.querySelector(".bloco-cabecalho");
    const inset=title?Math.round(title.getBoundingClientRect().top-title.parentElement!.getBoundingClientRect().top):null;
    return {overflows,words:tokens.join(" ").match(/[\p{L}\p{N}]+(?:[-.,:/][\p{L}\p{N}]+)*/gu)?.length??0,clipped,extra:document.documentElement.scrollWidth-innerWidth,gap,inset,scroll:getComputedStyle(document.documentElement).getPropertyValue("scrollbar-width"),copy:theme==="claro"?tokens.join(" "):undefined};
   },theme);
   record({name,...data});
   if(id==="ajustes-baixar-dados")await page.screenshot({path:resolve("../../test-results/fidelidade/ms66",name+".png"),animations:"disabled"});
  }
 }
}
test("Abas",async({page,app})=>{
 await app.abrir();
 await shots(page,"painel");
 await page.getByRole("button",{name:"Abrir menu",exact:true}).click();
 const links=await page.locator("#menu-destinos a").evaluateAll(links=>links.map(a=>a.getAttribute("href")??""));
 record({links});
 await page.keyboard.press("Escape");
 for(const path of new Set(links)){
  if(path==="/"||path==="/ajustes"||!path.startsWith("/"))continue;
  await abrirDestino(page,path);
  await shots(page,path.slice(1).replace(/[^a-z-]/g,"-"));
 }
});
test("Ajustes",async({page,app})=>{
 await app.abrir();
 await page.getByRole("link",{name:/minha conta/i}).click();
 await expect(page.locator(".ajustes-lista a").first()).toBeVisible();
 await shots(page,"ajustes");
 const links=await page.locator(".ajustes-lista a").evaluateAll(links=>links.map(a=>a.getAttribute("href")??""));
 for(const path of links){
  const trigger=page.locator('.ajustes-lista a[href="'+path+'"]');
  await trigger.evaluate(el=>el.scrollIntoView({block:"center"}));
  await trigger.click();
  const id=path.split("/").at(-1)??"";
  await expect(page.locator("#ajustes-"+id)).toBeVisible();
  await shots(page,"ajustes-"+id);
  await page.locator(".ajustes-voltar").press("Enter");
  await expect(trigger).toBeFocused();
 }
});
test("Curso",async({page,app})=>{
 await app.abrir();
 await abrirDestino(page,"/estudos");
 await page.getByRole("button",{name:"Novo curso"}).click();
 const form=page.getByRole("dialog",{name:"Novo curso"});
 await form.getByLabel("Nome do curso").fill("História da arte");
 await form.getByLabel("Criar caderno").uncheck();
 await shots(page,"novo-curso");
 await form.getByRole("button",{name:"Criar",exact:true}).click();
 await expect(page.getByRole("button",{name:"Nova matéria"})).toBeVisible();
 await shots(page,"estudos-curso");
 await page.getByRole("button",{name:"Excluir curso"}).click();
 await expect(page.getByRole("dialog",{name:"Excluir curso"})).toBeVisible();
 await shots(page,"excluir-curso");
});
