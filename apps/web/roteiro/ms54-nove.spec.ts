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
type Janela={diario:string[]};
for(const modo of ["na hora","depois de 150 ms","com o foco no menu"] as const){
 test("ms54 Escape "+modo,async({page,app})=>{
  await page.addInitScript(()=>{
   const w=window as unknown as Janela; w.diario=[];
   const quem=(e:EventTarget|null)=>e instanceof HTMLElement?(e.getAttribute("aria-label")??e.textContent??"").slice(0,16):"?";
   for(const tipo of ["keydown","contextmenu","focusin"]) document.addEventListener(tipo,e=>w.diario.push(Math.round(performance.now())+tipo.slice(0,5)+((e as KeyboardEvent).key??"")+"@"+quem(e.target)),true);
  });
  await page.emulateMedia({reducedMotion:"reduce"});
  await app.abrir();
  for(const nome of ["Ateliê","Caderno","Mostra"]){
   const r=await page.request.post("/api/v1/comandos",{headers:{...app.cabecalhos(),origin:new URL(page.url()).origin},data:{contract:"sync/v1",command:"criarProjeto",operation_id:crypto.randomUUID(),entity_id:crypto.randomUUID(),observed_version:null,after:null,changes:{name:{next:nome}},created_at:new Date().toISOString()}});
   expect((await r.json()).receipt.result).toBe("applied");
  }
  await abrirDestino(page,"/projetos");
  const caixas=page.getByRole("checkbox",{name:/^Selecionar /});
  await expect(caixas).toHaveCount(3);
  for(let i=0;i<3;i++)await caixas.nth(i).click();
  await expect(page.getByRole("status").filter({hasText:"3 projetos selecionados"})).toBeVisible();
  await page.evaluate(()=>{(window as unknown as Janela).diario=[];});
  await page.getByRole("button",{name:/^Pasta /}).first().click({button:"right"});
  const abrir=page.getByRole("menuitem",{name:"Abrir"});
  await expect(abrir).toBeVisible();
  if(modo==="depois de 150 ms")await page.waitForTimeout(150);
  if(modo==="com o foco no menu")await expect(abrir).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(abrir).toHaveCount(0);
  await page.waitForTimeout(300);
  const marcadas=await caixas.evaluateAll(cs=>cs.filter(c=>(c as HTMLInputElement).checked).length);
  const diario=await page.evaluate(()=>(window as unknown as Janela).diario.slice(-8));
  if(marcadas!==3)throw new Error("M"+marcadas+" "+diario.join(";"));
 });
}
