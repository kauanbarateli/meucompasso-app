// capturas: mc30-01ms54dia --project=next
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
const corrigida = true;
const nomes = {
 projetos: ["Ateliê de gravura", "Caderno de viagem", "Mostra de inverno"],
 tarefas: ["Separar as matrizes", "Reservar o ateliê", "Conferir o papel"],
 notas: ["Ideias para a exposição", "Papéis e tintas", "Visita ao ateliê"],
};
const medidas: unknown[] = [];
test.afterAll(async ({},info) => {
 await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"});
});
async function capturar(page: Page, id: string, grade=true) {
 await page.mouse.move(0,0);
 for(const width of grade?[390,1024,1440]:[390,1440]){
  await page.setViewportSize({width,height:width===390?844:900});
  await page.evaluate(()=>{window.scrollTo(0,0);for(const el of document.querySelectorAll(".conteudo,main,.notas,.tarefas,.projetos")) el.scrollTop=0;});
  for(const tema of ["claro","grafite"]){
   await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark", reducedMotion:"reduce"});
   await page.evaluate(async t=>{document.documentElement.setAttribute("data-mc-theme",t);await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));},tema);
   const nome = [id,tema,width].join("-");
   if(id==="painel-desfazer")await page.getByRole("button",{name:"Desfazer",exact:true}).scrollIntoViewIfNeeded();
   if(id==="financas-mes")await page.getByRole("button",{name:"Ver mês",exact:true}).scrollIntoViewIfNeeded();
   if(id==="estudos-permissao")await page.getByRole("button",{name:"Tentar novamente",exact:true}).scrollIntoViewIfNeeded();
   if(id==="estudos-descarte")await page.getByRole("button",{name:"Continuar editando"}).scrollIntoViewIfNeeded();
   await page.screenshot({path:resolve("../../test-results/fidelidade/ms54",nome+".png"),animations:"disabled"});
   const dados=await page.evaluate(()=>{
    const caixa=(el: Element)=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height].map(n=>Math.round(n*10)/10)};
    const lista=(s:string)=>[...document.querySelectorAll(s)].filter(e=>e.getBoundingClientRect().width);
    const itens=lista('.barra-lote, .tarefas-lote, .notas-lote, [role="status"], [role="alert"]').filter(el=>el.textContent?.trim()).map(el=>({
     texto:el.textContent?.slice(0,100),classe:el.className,pos:caixa(el),gap:getComputedStyle(el).gap,
     controles:[...el.querySelectorAll("button,select")].map(c=>[c.textContent?.slice(0,23),caixa(c),getComputedStyle(c).backgroundColor])
    }));
    const pasta=lista(".projetos-cartoes .selecao-marca")[0];
    return {excesso:document.documentElement.scrollWidth-innerWidth, itens, pasta:pasta?[caixa(pasta),getComputedStyle(pasta).backgroundColor,getComputedStyle(pasta).color, ...lista(".projetos-cartoes .menu-contexto > button, .projetos-cartoes .projetos-pasta-frente").slice(0,2).map(caixa)]:null};
   });
   medidas.push({nome,...dados});
   if(test.info().project.name.startsWith("mac-"))console.log("MEDIDAS "+JSON.stringify({nome,...dados}));
   if(corrigida && grade && !id.endsWith("resultado")){
    expect.soft(dados.excesso,nome).toBeLessThanOrEqual(1);
    await expect.soft(page.locator('.barra-lote [role="status"] :is(button,select)')).toHaveCount(0);
    const erros = await page.locator(".barra-lote").evaluateAll(barras => barras.flatMap(b=>{
     const controles = [...b.querySelectorAll('[role=status],button,select')].map(el=>el.getBoundingClientRect()).filter(p=>p.width);
     const area=b.getBoundingClientRect();
     return controles.filter((p,i)=>p.left < area.left-1 || p.right>area.right+1 || controles.slice(0,i).some(a=>!(p.left>=a.right+7||p.right<=a.left-7||p.top>=a.bottom+7||p.bottom<=a.top-7))).length;
    }));
    expect.soft(erros,nome).toEqual([0]);
   }
  }
 }
}

test("concluir em Seu dia mantém foco em um controle utilizável", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Prioridade sintética");
  await page.reload();
  const bloco = page.locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) });
  const caixa = bloco.getByRole("checkbox", { name: "Concluir Prioridade sintética" });
  await caixa.focus();
  await app.enviando(() => page.keyboard.press("Space"));
  await expect(bloco.getByRole("button", { name: "Desfazer" })).toBeFocused();
  const aviso = bloco.getByRole("status").filter({ hasText: "Tarefa concluída." });
  await expect(aviso).toHaveText("Tarefa concluída.");
  await expect(aviso.getByRole("button")).toHaveCount(0);
  await capturar(page,"painel-desfazer",false);
  await app.enviando(() => bloco.getByRole("button", { name: "Desfazer" }).click());
  await expect(caixa).toBeVisible();
});

