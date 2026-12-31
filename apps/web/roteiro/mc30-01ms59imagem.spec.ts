// capturas: mc30-01ms59imagem --project=next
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
    return {excesso:document.documentElement.scrollWidth-innerWidth,botoes,gaps};
   });
   medidas.push({nome,...dados});
   if(test.info().project.name.startsWith("mac-"))console.log("MEDIDAS "+JSON.stringify({nome,...dados}));
   if(novo&&width===900&&id==="projeto")expect.soft(dados.botoes.every(b=>b[2]),nome).toBe(true);
   if(novo)expect.soft(dados.excesso,nome).toBeLessThanOrEqual(1);
  }
 }
}
async function ir(page:Page,caminho:string){
 await page.evaluate(destino=>{history.pushState(null,"",destino);window.dispatchEvent(new PopStateEvent("popstate"));},caminho);
}
import {fileURLToPath} from "node:url";
test("Aparência mostra a foto aplicada e a gravura ao restaurar",async({app,page})=>{
 await app.abrir();
 await page.goto("/ajustes/aparencia");
 const ajustes = page.locator("section.conta-aparencia");
 const previa=ajustes.locator(".conta-previa-capa");
 await expect(previa).toBeVisible();
 const gravura=await previa.getAttribute("src");
 await ajustes.getByRole("button", {name:"Escolher imagem do Painel"}).click();
 const janela=page.getByRole("dialog",{name:"Imagem do Painel"});
 const caminho=fileURLToPath(new URL("../tests/fixtures/imagem-larga.png",import.meta.url));
 await janela.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(caminho);
 await janela.getByRole("button",{name:"Aplicar imagem"}).click();
 await expect(janela).toBeHidden({timeout:15000});
 await expect(previa).toHaveAttribute("src",/^data:image\//);
 const salva=await previa.getAttribute("src");
 await fotoDaTela();
 async function fotoDaTela(){await previa.evaluate((el:HTMLImageElement)=>el.decode());}
 await foto(page,"previa-foto"); await page.reload();
 await expect(previa).toHaveAttribute("alt","Prévia da foto do Painel");
 expect(await previa.getAttribute("src")===salva).toBe(true);
 await fotoDaTela();
 await ajustes.getByRole("button",{name:"Restaurar paisagem original"}).click();
 await expect(previa).toHaveAttribute("src",gravura??"");
});
