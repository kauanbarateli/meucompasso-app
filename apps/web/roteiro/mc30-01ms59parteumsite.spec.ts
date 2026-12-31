// capturas: mc30-01ms59parteumsite --project=next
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
test("visão ao retornar",async({app,page})=>{
 await app.abrir();await abrirDestino(page,"/agenda");
 await page.getByRole("button",{name:"Mês",exact:true}).click();
 await ir(page,"/ajustes");await expect(page.locator(".ajustes")).toBeVisible();
 await ir(page,"/agenda");
 await expect(page.locator(".agenda-vistas button[aria-pressed=true]")).toBeVisible();
 if(novo)await expect(page.getByRole("button",{name:"Mês",exact:true})).toHaveAttribute("aria-pressed","true");
 await foto(page,"agenda");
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
const nomes = {
 projetos: ["Ateliê de gravura", "Caderno de viagem", "Mostra de inverno"],
 tarefas: ["Separar as matrizes", "Reservar o ateliê", "Conferir o papel"],
 notas: ["Ideias para a exposição", "Papéis e tintas", "Visita ao ateliê"],
};
for(const area of ["projetos","tarefas"] as const){
 test("seleção e retorno de "+area,async({page,app,casca})=>{
  test.setTimeout(130000);
  await page.emulateMedia({reducedMotion:"reduce"});
  await app.abrir();
  const mac=casca==="memoria";
  if(area==="tarefas"){
    for (const nome of nomes.tarefas) await app.tarefaDeOntem(nome);
    if(!mac) await page.reload();
  }else if(mac){
    await page.evaluate(dados=>{
      const itens=dados.map((nome,i)=>({nome,id:"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c0"+i,version:1}));
      window.memoria.projetosDeProva={hoje:"2026-03-16",entregas:[],projetos:itens.map(i=>({...i,arquivado:false,capa_id:null,capa_pendente_id:null,proxima:null,folhas:[],progresso:{concluidas:0,contam:0,canceladas:0,porcentagem:null}}))};
      type Pedido={type:string;name?:string};
      const ponte=(window as unknown as {webkit:{messageHandlers:{ponte:{postMessage(p:Pedido):Promise<unknown>}}}}).webkit.messageHandlers.ponte;
      const orig=ponte.postMessage.bind(ponte);
      ponte.postMessage=async pedido=>{
        const ok=(data:unknown)=>({contract:"ponte-mac/v1",ok:true,data});
        if(pedido.type==="consultar"&&pedido.name==="cadernos")return ok({items:[],quick_total:3,total:3});
        if(pedido.type==="consultar"&&pedido.name==="notas")return ok({items:itens.map(({id,nome,version})=>({id,version,title:nome,first_line:"",notebook_id:null,notebook_name:null,changed_at:"2026-03-16T12:00:00.000Z",archived:false,versoes:0})),mais:false});
        return orig(pedido);
      };
    },nomes[area]);
  }else if(area==="projetos"){
   for(const nome of nomes.projetos){
    const resposta=await page.request.post("/api/v1/comandos",{headers:{...app.cabecalhos(),origin:new URL(page.url()).origin},data:{contract:"sync/v1",command:"criarProjeto",operation_id:crypto.randomUUID(),entity_id:crypto.randomUUID(),observed_version:null,after:null,changes:{name:{next:nome}},created_at:new Date().toISOString()}});
    expect((await resposta.json()).receipt.result).toBe("applied");
   }
  }
  await abrirDestino(page,"/"+area);
  if(!mac&&String(area)==="notas"){
   for(const nome of nomes.notas){
    await page.getByRole("button",{name:"Nova nota rápida"}).click();
    const modal=page.getByRole("dialog",{name:"Nova nota"});
    await modal.getByLabel("Anotação").fill(nome);
    await modal.getByRole("button",{name:"Salvar"}).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByLabel("Selecionar "+nome)).toBeVisible();
   }
  }
  const caixas=page.getByRole("checkbox",{name:/^Selecionar /});
  await expect(caixas).toHaveCount(3);
  const status=page.getByRole("status");
  await caixas.first().press("Space");
  await expect(status.filter({hasText:/1 (projeto|nota|tarefa)s? selecionad/})).toBeVisible();
 await foto(page,area+"-1");
 if (area==="projetos"){
 const lista=page.getByRole("button",{name:/^Menu do projeto /});
 if(novo)await expect(page.getByText("Nenhum material ligado a projetos.")).toBeVisible();
 await foto(page,"materiais",".projetos-blocos .bloco:last-child");
 if(novo){
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.setViewportSize({width:390,height:844});
  await lista.nth(1).click();
  await expect(page.getByRole("menuitem",{name:"Abrir",exact:true})).toBeVisible();
 }
 }
 });
}
import type { Casca } from "./casca.ts";
async function prepararCurso(page: Page, app: Casca) {
  await app.abrir();
  const curso = crypto.randomUUID();
  const materia = crypto.randomUUID();
  const state = JSON.stringify({
    name: "Curso do plano sintético",
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Cor sintética",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: ["Aula 1", "Aula 2"].map((name) => ({
          id: crypto.randomUUID(),
          name,
          minutes: 30,
          completed: false,
        })),
      },
    ],
  });
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      created_at: new Date().toISOString(),
      operation_id: crypto.randomUUID(),
      entity_id: curso,
      command: "aceitarCurso",
      observed_version: null,
      after: null,
      changes: { state: { next: state }, notebook_name: { next: null } },
    },
  });
  expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
  return { curso, materia };
}

/** Aceita uma prévia real sem percorrer o formulário, para as provas da sessão. */
async function prepararPlano(page: Page, app: Casca) {
  const { curso, materia } = await prepararCurso(page, app);
  const janela = {
    course_id: curso,
    subject_id: materia,
    exam_on: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
    minutes_per_day: 60,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: 480,
    to: 1320,
    removed: [],
  };
  const resposta = await page.request.post("/api/v1/consultas/previaDoPlano", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: { pedido: JSON.stringify({ ...janela, plan_id: null }) },
  });
  const previa = (await resposta.json()).data as {
    status: string;
    sessions: Record<string, unknown>[];
  };
  expect(previa.status).toBe("calculada");
  const sessions = previa.sessions.map(({ title: _, ...sessao }) => ({
    id: crypto.randomUUID(),
    ...sessao,
  }));
  expect(sessions.length).toBeGreaterThan(0);
  const aceite = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      created_at: new Date().toISOString(),
      operation_id: crypto.randomUUID(),
      entity_id: crypto.randomUUID(),
      command: "aceitarPlano",
      observed_version: null,
      after: null,
      changes: { state: { next: JSON.stringify({ ...janela, sessions }) } },
    },
  });
  expect(await aceite.json()).toMatchObject({ receipt: { result: "applied" } });
  await page.goto("/estudos");
  await page.getByRole("button", { name: "Ver plano" }).click();
}

test("protege o rascunho e registra no plano", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
 await expect(linha).toBeVisible();
 await foto(page,"estudos");
});
