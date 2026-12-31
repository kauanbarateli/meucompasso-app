// capturas: mc30-01ms66entregasite --project=next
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
    const inner=[...root.querySelectorAll("*")].filter(el=>el.clientHeight>2&&el.scrollHeight>el.clientHeight+4&&["auto","scroll","hidden"].includes(getComputedStyle(el).overflowY)&&el.textContent?.trim()).map(el=>[el.nodeName,el.className,el.scrollHeight,el.clientHeight,getComputedStyle(el).overflowY]);
    const buttons=[...root.querySelectorAll("button")].filter(b=>/^(Cancelar|Excluir curso)$/.test(b.innerText));
    const gap=buttons.length===2?Math.round(Math.max(buttons[1]!.getBoundingClientRect().left-buttons[0]!.getBoundingClientRect().right,buttons[1]!.getBoundingClientRect().top-buttons[0]!.getBoundingClientRect().bottom)):null;
    const title=root.querySelector(".bloco-cabecalho");
    const inset=title?Math.round(title.getBoundingClientRect().top-title.parentElement!.getBoundingClientRect().top):null;
    return {inner,overflows,words:tokens.join(" ").match(/[\p{L}\p{N}]+(?:[-.,:/][\p{L}\p{N}]+)*/gu)?.length??0,clipped,extra:document.documentElement.scrollWidth-innerWidth,gap,inset,scroll:getComputedStyle(document.documentElement).getPropertyValue("scrollbar-width"),copy:theme==="claro"?tokens.join(" "):undefined};
   },theme);
   record({name,...data});
   await page.screenshot({path:resolve("../../test-results/fidelidade/ms66",name+".png"),animations:"disabled"});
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
for (const width of [390, 1440]) {
  test(`Ajustes a ${width} px rola sem barra por teclado, roda e foco`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 540 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.abrir();
    await abrirDestino(page, "/ajustes");
    const links = page.locator(".ajustes-lista a");
    await expect(links.first()).toBeVisible();
    // Na Cápsula estreita só o conteúdo acima da barra rola. No desktop rola a página.
    const viewport = page.locator(width === 390 ? "main" : "html");
    const position = () => viewport.evaluate((el) => Math.round(el.scrollTop));
    const top = async () => {
      await viewport.evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
      await expect.poll(position).toBe(0);
    };
    await expect(viewport).toHaveCSS("scrollbar-width", "none");
    await links.first().focus();
    await top();
    const metrics={width,bar:await viewport.evaluate(el=>getComputedStyle(el).getPropertyValue("scrollbar-width")),start:await position(),height:540};
    async function stage(name:string){
      await page.waitForTimeout(360);
      record({...metrics,stage:name,y:await position()});
      await page.screenshot({path:resolve("../../test-results/fidelidade/ms66","rolagem-"+width+"-"+name+".png"),animations:"disabled"});
    }
    await stage("inicio");
    await page.keyboard.press("PageDown");
    await expect.poll(position).toBeGreaterThan(0);
    await stage("teclado");
    await top();
    await page.mouse.move(width / 2, 240);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 16);
    await expect.poll(position).toBeGreaterThan(0);
    await stage("roda");
    await top();
    await links.last().focus();
    await expect(links.last()).toBeFocused();
    await expect(links.last()).toBeInViewport();
    await expect.poll(position).toBeGreaterThan(0);
    await stage("foco");
    await page.locator("#abrir-ajustes-timbro").click();
    const title = page.locator("#ajustes-timbro .bloco-cabecalho").first();
    await expect(title).toBeVisible();
    const space = await title.evaluate((el) => {
      const card = el.closest(".bloco");
      if (!card) throw new Error("Falta o bloco de transcrição.");
      return el.getBoundingClientRect().top - card.getBoundingClientRect().top;
    });
    expect(space).toBeGreaterThanOrEqual(16);
  });
}


test("Lista e janela em pouca altura",async({page,app})=>{
  await page.setViewportSize({width:390,height:540});
  await app.abrir();
  await page.getByRole("button",{name:"Abrir menu",exact:true}).click();
  const menu=page.locator("#menu-destinos");
  await expect(menu).toBeVisible();
  await menu.locator("a").last().focus();
  await expect(menu.locator("a").last()).toBeInViewport();
  record({menu:await menu.evaluate(el=>[el,el.parentElement!,el.parentElement!.parentElement!].map(e=>[e.nodeName,getComputedStyle(e).getPropertyValue("scrollbar-width"),e.scrollTop,e.scrollHeight,e.clientHeight]))});
  await page.screenshot({path:resolve("../../test-results/fidelidade/ms66","rolagem-lista.png")});
  await page.keyboard.press("Escape");
  await abrirDestino(page,"/estudos");
  await page.getByRole("button",{name:"Novo curso"}).click();
  const dlg=page.getByRole("dialog",{name:"Novo curso"});
  const content=dlg.locator(":scope > div:not([hidden])").first();
  await expect(content).toBeVisible();
  await page.setViewportSize({width:390,height:294});
  const read=async(stage:string)=>{
    await page.waitForTimeout(400);
    record({stage,dlg:await content.evaluate(el=>({bar:getComputedStyle(el).getPropertyValue("scrollbar-width"),y:el.scrollTop,max:el.scrollHeight-el.clientHeight,title:el.parentElement!.querySelector("h2")!.getBoundingClientRect().top,footer:el.querySelector(".dialogo-rodape")!.getBoundingClientRect().bottom}))});
    await page.screenshot({path:resolve("../../test-results/fidelidade/ms66","rolagem-janela-"+stage+".png"),animations:"disabled"});
  };
  await content.evaluate(el=>el.scrollTop=0);
  await read("inicio");
  const box=await content.boundingBox();
  if(!box)throw Error("Janela não encontrada");
  await page.mouse.move(box.x+12,box.y+22);
  await page.mouse.wheel(0,360);
  await read("roda");
  await expect.poll(()=>content.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await dlg.getByLabel("Nome do curso").focus();
  await content.evaluate(el=>el.scrollTop=0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await read("teclado");
  await expect(dlg.getByRole("button",{name:"Criar",exact:true})).toBeInViewport();
});
