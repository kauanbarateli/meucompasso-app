// capturas: mc30-01ms54site --project=next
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

for(const area of ["projetos","notas","tarefas"] as const){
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
  if(!mac&&area==="notas"){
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
  await capturar(page,area+"-1");
  if(area==="projetos"){
    await page.getByRole("button",{name:/^Excluir selecionad/}).press("Enter");
    const confirmacao=page.getByRole("dialog",{name:/Excluir/});
    await expect(confirmacao).toBeVisible();
    await capturar(page,area+"-confirmar",false);
    await confirmacao.getByRole("button",{name:"Cancelar"}).press("Enter");
    await expect(confirmacao).toHaveCount(0);
  }
  await caixas.nth(1).click();
  await caixas.nth(2).click();
  await expect(status.filter({hasText:/3 (projetos|notas|tarefas) selecionad/})).toBeVisible();
  await capturar(page,area+"-3");
  await page.getByRole("button",{name:/^Excluir selecionad/}).click();
  const dlg=page.getByRole("dialog",{name:/Excluir/});
  await expect(dlg).toContainText("3 "+area);
  await dlg.getByRole("button",{name:"Cancelar"}).click();
  await expect(dlg).toHaveCount(0);
  if(area==="projetos"){
   const menu=page.getByRole("button",{name:/Menu do projeto/}).first();
   await menu.click();
   const escolha=page.getByRole("menuitem",{name:"Escolher capa"});
   await expect(page.getByRole("menuitem",{name:"Abrir"})).toBeVisible();
   await capturar(page,area+"-menu",false);
   if(corrigida){
    await escolha.click();
    const capa=page.getByRole("dialog",{name:"Capa do projeto"});
    await expect(capa).toBeVisible();
    await capturar(page,area+"-capa",false);
    await page.keyboard.press("Escape");
    await expect(capa).toBeHidden();
    await page.getByRole("button",{name:/^Pasta /}).first().click({button:"right"});
    await expect(escolha).toBeVisible();
   }
   await page.keyboard.press("Escape");
  }
  if(mac && area!=="tarefas")return;
  await caixas.last().press("Space");
  await caixas.nth(1).press("Space");
  const acao=page.getByRole("button",{name:/^(Arquivar|Concluir) selecionad/});
  await acao.press("Enter");
  const sucesso=status.filter({hasText:/1 (projetos? arquivad|notas? (alterad|arquivad)|tarefas? concluíd)/});
  await expect(sucesso).toBeVisible();
  await capturar(page,area+"-resultado",true);
  await page.getByRole("button",{name:"Desfazer",exact:true}).press("Enter");
  await expect(status.filter({hasText:/1 (projeto|nota|tarefa)s? desfeit/})).toBeVisible();
  await capturar(page,area+"-desfazer",false);
  if(mac)return;
  await expect(caixas).toHaveCount(3);
  await caixas.first().press("Space");
  await caixas.last().click({modifiers:["Shift"]});
  let recusar=true;
  await page.route("**/api/v1/comandos",async rota=>{
    const p=rota.request().postDataJSON();
    if(!recusar || !["concluirTarefa","arquivarProjeto","organizarNota"].includes(p.command))return rota.continue();
    recusar=false;
    return rota.fulfill({json:{receipt:{operation_id:p.operation_id,entity_id:p.entity_id,result:"conflict",code:null,message:"Mudou em outro lugar.",version:p.observed_version,change_number:null}}});
  });
  await acao.click();
  await expect(page.locator(".projetos-blocos,.notas,.tarefas-lista").getByRole("status").filter({hasText:/Confira estes registros|Não foi possível alterar/})).toBeVisible();
  await capturar(page,area+"-falha",false);
 });
}

test("quadro de tarefas",async({page,app,casca})=>{
 await app.abrir();
 await app.tarefaDeOntem("Revisar o catálogo");
 if(casca==="next")await page.reload();
 await abrirDestino(page,"/tarefas");
 await page.getByRole("button",{name:"Quadro",exact:true}).click();
 await page.getByLabel("Selecionar Revisar o catálogo").press("Space");
 await page.getByLabel("Mover para").selectOption("in_progress");
 await capturar(page,"quadro-1");
});

test("sem rede",async({page,casca,app})=>{
 if(casca==="memoria"){
  await page.goto("/?cor6=lista");
  await page.evaluate(()=>{
   const prova=(window as unknown as {cor6:{prepararTarefa():void;mudarRede(v:boolean):void}}).cor6;
   prova.prepararTarefa();
  });
  await expect(page.getByLabel("Selecionar Tarefa para editar")).toBeVisible();
  await page.evaluate(()=>(window as unknown as {cor6:{mudarRede(v:boolean):void}}).cor6.mudarRede(false));
  await page.getByLabel("Selecionar Tarefa para editar").click();
  await capturar(page,"tarefas-sem-rede",false);
  await page.getByRole("button",{name:/^Concluir selecionad/}).click();
  await expect.poll(async()=>page.evaluate(()=>(window as unknown as {cor6:{fila():unknown[]}}).cor6.fila().length)).toBe(1);
  await capturar(page,"tarefas-fila",false);
 }else{
  await app.abrir();
  await app.tarefaDeOntem("Revisar a impressão");
  await page.reload();await abrirDestino(page,"/tarefas");
  await page.getByLabel("Selecionar Revisar a impressão").press("Space");
  await page.context().setOffline(true);
  await page.getByRole("button",{name:/^Concluir selecionad/}).click();
  await expect(page.getByText("Confirmar alteração anterior")).toBeVisible();
  await capturar(page,"tarefas-sem-rede",false);
 }
});

test("exclusão e conclusão individuais",async({page,app,casca})=>{
 await app.abrir();
 const titulo="Conferir a impressão";
 await app.tarefaDeOntem(titulo);
 if(casca==="next")await page.reload();
 await abrirDestino(page,"/tarefas");
 await page.getByLabel("Concluir "+titulo).click();
 const desfazer=page.getByRole("button",{name:"Desfazer",exact:true});
 await expect(desfazer).toBeVisible();
 await capturar(page,"tarefas-conclusao",false);
 await desfazer.click();
 await expect(desfazer).toBeHidden();
 await page.getByRole("button",{name:titulo,exact:true}).click();
 const detalhe=page.getByRole("dialog",{name:"Detalhes da tarefa"});
 await detalhe.getByRole("button",{name:"Excluir tarefa",exact:true}).click();
 await detalhe.getByRole("button",{name:"Confirmar exclusão",exact:true}).click();
 await expect(desfazer).toBeVisible();
 await capturar(page,"tarefas-exclusao",false);
 await desfazer.press("Enter");
 await expect(page.getByRole("button",{name:titulo,exact:true})).toBeVisible();
});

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
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Observação").fill("Rascunho no plano");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
  await plano.getByRole("button", { name: "Remover plano" }).click();
  await expect(plano.getByRole("alert")).toContainText("Descartar as alterações?");
await capturar(page,"estudos-descarte",false);
await plano.getByRole("button", { name: "Continuar editando" }).click();
await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
});

test("concluir em Seu dia mantém foco em um controle utilizável", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Prioridade sintética");
  await page.reload();
  const bloco = page.locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) });
  const caixa = bloco.getByRole("checkbox", { name: "Concluir Prioridade sintética" });
  await caixa.focus();
  await app.enviando(() => page.keyboard.press("Space"));
  await expect(bloco.getByRole("button", { name: "Desfazer" })).toBeFocused();
  await capturar(page,"painel-desfazer",false);
  await app.enviando(() => bloco.getByRole("button", { name: "Desfazer" }).click());
  await expect(caixa).toBeVisible();
});

test("conta em outro mês oferece abrir o mês do vencimento", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "O registro precisa do serviço autenticado.");
  await app.abrir();
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  const hoje: string = (await resposta.json()).data.hoje;
  const data = new Date(`${hoje.slice(0, 7)}-01T12:00:00Z`);
  data.setUTCMonth(data.getUTCMonth() + 1);
  const vencimento = data.toISOString().slice(0, 10);
  const mes = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(data);
  await page.goto("/financas");
  await page.getByRole("button", { name: "Nova conta", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar conta" });
  await janela.getByLabel("Nome da conta").fill("Conta de outro mês");
  await janela.getByLabel("Valor em R$").fill("10,00");
  await janela.getByLabel(/^Vencimento/).fill(vencimento);
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `Conta salva em ${mes}.` }),
  ).toBeVisible();
  await capturar(page,"financas-mes",false);
  await page.getByRole("button", { name: "Ver mês" }).click();
  await expect(page.getByRole("button", { name: /Conta de outro mês/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver mês" })).toHaveCount(0);
});

test("a falta de acesso aos cursos permite tentar de novo", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova controla a resposta do serviço.");
  await app.abrir();
  const espera = Promise.withResolvers<void>();
  const caminho = "**/api/v1/consultas/cursos**";
  await page.route(caminho, async (rota) => {
    await espera.promise;
    await rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    });
  });
  await page.goto("/estudos", { waitUntil: "domcontentloaded" });
  try {
    await expect(page.getByText("Carregando cursos…")).toBeVisible();
  } finally {
    espera.resolve();
  }
  const aviso = page
    .getByRole("alert")
    .filter({ hasText: "Você não tem permissão para ver os cursos." });
  await expect(aviso).toBeVisible();
  await capturar(page,"estudos-permissao",false);
  await page.unroute(caminho);
  await aviso.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(page.getByRole("heading", { name: "Você ainda não criou um curso." })).toBeVisible();
});
