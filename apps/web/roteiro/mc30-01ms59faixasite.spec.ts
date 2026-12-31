// capturas: mc30-01ms59faixasite --project=next
import { expect, test } from "./casca.ts";
import { abrirDestino } from "./abrir-destino.ts";
import type { Page } from "@playwright/test";
import { resolve } from "node:path";

import { subirComCofre } from "./servico-com-cofre.ts";
test.use({baseURL:async({baseURL},use,info)=>{
 if(info.project.name!=="next")return use(baseURL);
 process.env.ARQUIVOS_SIMULADOS="1";
 const server=await subirComCofre("start",crypto.randomUUID());
 const anterior=process.env.APP_ORIGEM;
 process.env.APP_ORIGEM=server.origem;
 try {await use(server.origem);} finally {process.env.APP_ORIGEM=anterior; await server.parar();}
}});
test.beforeEach(async ({page,casca})=>{
 if(casca==="next")await page.clock.setFixedTime(new Date());
});
import { preencherCadastro, botaoDeCriar } from "./cadastro-pela-tela.ts";
const novo = true;
test.setTimeout(155000);
const medidas: unknown[] = [];
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"});});
async function foto(page:Page,id:string,alvo?:string){
 await page.mouse.move(0,0);
 for(const width of [900,1440,390]){
  await page.setViewportSize({width,height:width===900?600:width===390?844:900});
  for(const tema of ["claro","grafite"]){
   await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark", reducedMotion:"reduce"});
   const nome = [id,tema,width].join("-");
   await page.evaluate(async ({tema,alvo})=>{
    document.documentElement.setAttribute("data-mc-theme",tema);
    await document.fonts.ready;
    for(const el of document.querySelectorAll(".conteudo,main,.ajustes,.projetos,.estrutura"))el.scrollTop=0;
    window.scrollTo(0,0);
    if(alvo) document.querySelector(alvo)?.scrollIntoView({block:"start"});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   },{tema,alvo});
   await page.screenshot({path:resolve("../../test-results/fidelidade/ms59",nome+".png"),animations:"disabled"});
   const dados=await page.evaluate(()=>{
    const botoes=[...document.querySelectorAll(".projetos-resumo .projetos-acoes button")].map(b=>{
      const {left,top,width,height,bottom}=b.getBoundingClientRect();
      return [b.textContent,Math.round(bottom),b.contains(document.elementFromPoint(left+width/2,top+height/2))];
    });
    const blocos=[...document.querySelectorAll("#ajustes-inteligencia-artificial .bloco")];
    const gaps=blocos.slice(1).map((b,i)=>Math.round(b.getBoundingClientRect().top-(blocos[i]?.getBoundingClientRect().bottom??0)));
    const barra=document.querySelector("aside.menu")?.getBoundingClientRect().top??0;
    const pagina=document.querySelector("main")?.getBoundingClientRect().bottom??innerHeight;
    return {excesso:document.documentElement.scrollWidth-innerWidth,botoes,gaps,espaco:Math.round(barra-pagina)};
   });
   medidas.push({nome,...dados});
   if(test.info().project.name.startsWith("mac-"))console.log("MEDIDAS "+JSON.stringify({nome,...dados}));
   if(novo&&width===900&&id==="projeto")expect.soft(dados.botoes.every(b=>b[2]),nome).toBe(true);
   if(novo)expect.soft(dados.excesso,nome).toBeLessThanOrEqual(1);
   if(width<=1000) expect.soft(dados.espaco,nome).toBeGreaterThanOrEqual(0);
  }
 }
}
async function ir(page:Page,caminho:string){
 await page.evaluate(destino=>{history.pushState(null,"",destino);window.dispatchEvent(new PopStateEvent("popstate"));},caminho);
}
test("Ajustes, subpáginas e retorno ao controle de origem",async({page,app,casca})=>{
 await app.abrir();
 if(casca==="next")await page.goto("/ajustes");else await page.getByRole("link",{name:/minha conta/i}).click();
 await expect(page.locator(".ajustes")).toBeVisible();
 await expect(page.locator(".ajustes .esqueleto")).toHaveCount(0);
 await expect(page.locator(".ajustes-lista a").first()).toBeVisible();
 await foto(page,"ajustes");
 const destinos=await page.locator(".ajustes-lista a").evaluateAll(links=>links.map(a=>a.getAttribute("href")??""));
 expect(destinos).toEqual(expect.arrayContaining(["/ajustes/aparencia","/ajustes/menu","/ajustes/atalhos","/ajustes/perfil"]));
 for (const destino of destinos){
  const id=destino.split("/").at(-1)??"";
  await page.setViewportSize({width:900,height:600});
  const origem=page.locator('.ajustes-lista a[href="'+destino+'"]');
  await origem.evaluate(a=>a.scrollIntoView({block:"center"}));
  await origem.click();
  const secao=page.locator("#ajustes-"+id);
  await expect(secao).toBeVisible();
  await expect(secao.locator(".esqueleto")).toHaveCount(0);
  if(id==="aparencia"){
    await expect(page.locator(".conta-previa-capa")).toBeVisible();
    await page.locator(".conta-previa-capa").evaluate((img:HTMLImageElement)=>img.decode());
  }
  if(id==="atalhos"){
   await expect(page.locator(".atalhos li").first()).toBeVisible();
   await expect(page.locator(".atalhos-sem")).toHaveCount(0);
  }
  if(["aparencia","perfil","menu","atalhos","conexoes","inteligencia-artificial"].includes(id))await foto(page,id);
  else{
    await page.mouse.move(0,0);
    await page.evaluate(()=>{for(const el of document.querySelectorAll(".conteudo,main,.ajustes,.estrutura"))el.scrollTop=0;window.scrollTo(0,0)});
    await page.screenshot({path:resolve("../../test-results/fidelidade/ms59",id+"-grafite-900.png"),animations:"disabled"});
  }
  const v=page.locator(".ajustes-voltar");
  await v.press("Enter");
  await expect(origem).toBeFocused();
  const item={destino,casca,voltou:true};
  medidas.push(item);
  if(test.info().project.name.startsWith("mac-"))console.log("MEDIDAS "+JSON.stringify(item));
 }
});
