// capturas: mc30-01ms59pastasite --project=next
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
const novo = false;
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
test("detalhe da pasta",async({app,page,casca})=>{
 await app.abrir();
 const nome="Ateliê de gravura";
 if(casca==="memoria")await page.evaluate(nome=>{
 const hoje="2026-03-16";
 const projeto={nome,id:"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",version:1,arquivado:false,capa_id:null,capa_pendente_id:null,proxima:null,folhas:[],progresso:{concluidas:0,contam:0,canceladas:0,porcentagem:null}};
 window.memoria.projetosDeProva={hoje,entregas:[],projetos:[projeto]};
 window.memoria.projetoDeProva={hoje,projeto:{...projeto,inicio:hoje},tarefas:[],semProjeto:[]};
 },nome);else{
 const resposta=await page.request.post("/api/v1/comandos",{headers:{...app.cabecalhos(),origin:new URL(page.url()).origin},data:{contract:"sync/v1",command:"criarProjeto",operation_id:crypto.randomUUID(),entity_id:crypto.randomUUID(),observed_version:null,after:null,changes:{name:{next:nome}},created_at:new Date().toISOString()}});
 expect((await resposta.json()).receipt.result).toBe("applied");
 }
 await abrirDestino(page,"/projetos");
 await page.getByRole("button",{name:/^Pasta Ateliê/}).first().click();
 await page.getByRole("button",{name:"Abrir projeto Ateliê de gravura",exact:true}).click();
 await expect(page.locator(".projetos-resumo .projetos-acoes")).toBeVisible();
 await foto(page,"projeto");
});
test("cartão do Drive",async({app,page})=>{
 await page.route("**/api/v1/consultas/drive",async route=>{
 const resposta=await route.fetch();
 const corpo=await resposta.json();
 await route.fulfill({response:resposta,json:{...corpo,data:{...corpo.data,total_bytes:2410000000,trash_bytes:4750000}}});
 });
 await app.abrir();
 const cartao=page.locator(".bloco").filter({hasText:/usados,|na lixeira/}).last();
 if(await cartao.isVisible() || await cartao.waitFor({timeout:4000}).then(()=>true,()=>false)){
 await cartao.evaluate(b=>b.setAttribute("data-prova","drive"));
 await foto(page,"drive","[data-prova=drive]");
 }else await foto(page,"painel");
});
test("cadastro e boas-vindas",async({page,casca})=>{
 test.skip(casca!=="next");
 await page.goto("/criar-conta");
 await expect(page.getByLabel("Nome",{exact:true})).toBeVisible();
 await foto(page,"cadastro");
 await preencherCadastro(page,{nome:"Lia",email:"lia-"+crypto.randomUUID()+"@example.test",senha:"Veleiro.90-Primavera!"+crypto.randomUUID()});
 await botaoDeCriar(page).click();
 await expect(page.getByRole("button",{name:"Vamos começar"})).toBeVisible();
 await foto(page,"primeiro");
 await page.route("**/api/v1/consultas/contasConectadas",async route=>{
 const resposta=await route.fetch();
 const corpo=await resposta.json();
 await route.fulfill({response:resposta,json:{...corpo,data:{...corpo.data,servicos:[],conexoes:[]}}});
 });
 await page.getByRole("button",{name:"Vamos começar"}).click();
 await page.getByRole("button",{name:"Usar só o nome"}).click();
 await page.getByRole("button",{name:"Decidir depois"}).click();
 const cofre=page.getByRole("button",{name:"Configurar o Cofre depois"});
 await expect(cofre.or(page.getByRole("heading",{name:"Suas contas"})).first()).toBeVisible();
 if(await cofre.isVisible())await cofre.click();
 await expect(page.getByText("Não há serviço para conectar agora.")).toBeVisible();
 await foto(page,"contas");
});
