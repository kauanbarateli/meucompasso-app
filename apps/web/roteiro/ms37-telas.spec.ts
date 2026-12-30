// capturas: mc30-01ms37detalheb --project=next
import {resolve} from "node:path";
import {expect,test,criarConta,notaSalva} from "./casca.ts";
import {subirComCofre} from "./servico-com-cofre.ts";
import type { Page } from "@playwright/test";
import type { ItemDoDrive } from "@app/arquivos/contrato";
import type { SugestoesDeProva } from "./memoria/sugestoes.ts";
let server:Awaited<ReturnType<typeof subirComCofre>>;
let account:Awaited<ReturnType<typeof criarConta>>;
test.use({baseURL:async({baseURL},use,info)=>{
 if(info.project.name!=="next")return use(baseURL);
 account=await criarConta();
 server=await subirComCofre("start",account.titular);
 try {await use(server.origem)} finally {await server.parar()}
}});
const data = "2026-12-28T12:40:00Z";
const id = (numero: number) => `00000000-0000-4000-8000-${numero.toString().padStart(12, "0")}`;

const PERMISSOES = [
  { id: "consultar_tarefas", nome: "Consultar tarefas atribuídas a mim" },
  { id: "alterar_tarefas", nome: "Alterar tarefas, com a sua confirmação" },
];
const CLICKUP = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Suas tarefas do ClickUp, com a sua chave.",
  entrada: "chave",
  permissoes: PERMISSOES,
};
const CONTA = {
  ...CLICKUP,
  id: id(50),
  version: 1,
  rotulo: "Conta sintética",
  situacao: "conectado",
  motivo: null,
  acesso: "consultar",
  permissoes: PERMISSOES.map((permissao) => ({ ...permissao, concedida: true })),
  conectadaEm: data,
  atualizadaEm: data,
};
const item = (kind: string, numero: number, external_id: string, name: string) => ({
  id: id(numero),
  workspace_id: "9001",
  kind,
  external_id,
  space_id: kind === "workspace" ? "" : "s1",
  name,
  selected: kind !== "workspace",
  loaded_at: data,
  version: 1,
});
const SEM_ESCOLHA = {
  itens: [],
  situacoes: [],
  cargas: [],
  perdas: 0,
  descobrindo: false,
  esperando: false,
  semResposta: false,
  falhou: false,
};
const COM_TAREFAS = {
  ...SEM_ESCOLHA,
  tarefas: 12,
  itens: [
    item("workspace", 60, "9001", "Estúdio Norte"),
    item("space", 61, "s1", "Produção"),
    item("list", 62, "l1", "Entregas"),
    item("list", 63, "l2", "Revisões"),
  ],
};

const curta = "00000000-0000-4000-8000-000000000101";
const ausente = "00000000-0000-4000-8000-000000000103";
const fala = "00000000-0000-4000-8000-000000000001";

const arquivo = (id: string, name: string): ItemDoDrive => ({
  id,
  name,
  kind: "file",
  parent_id: null,
  version: 1,
  origin: "timbro",
  media_type: "application/json",
  status: "ready",
  modified_at: "2026-03-16T14:00:00Z",
  trash_id: null,
  deleted_at: null,
  expires_at: null,
});

const sugestao = (numero: number, titulo: string, prazo: string | null) => ({
  tarefa: `00000000-0000-4000-8000-${String(numero + 200).padStart(12, "0")}`,
  version: 1,
  situacao: "aberta" as const,
  titulo,
  prazo,
  hora: null,
  fala,
  falante: { rotulo: "Pessoa 1", situacao: "confirmed" as const },
  trecho: "Fala sintética.",
});

const sugestoes: SugestoesDeProva = {
  resposta: {
    revision: 1,
    version: 1,
    status: "pronto",
    availability: "disponivel",
    estimated_cents: 1,
    sent_all: true,
    items: [
      sugestao(1, "Enviar a proposta revisada", "2099-01-05"),
      sugestao(2, "Ligar para confirmar a próxima reunião", null),
    ],
    cadastradas: [
      {
        tarefa: "00000000-0000-4000-8000-000000000209",
        titulo: "Revisar a ata",
        fala,
        mudou: false,
      },
    ],
  },
  encontradas: [],
  falharProximaProcura: false,
  operacoes: [],
};

/** O fluxo de capturas do GitHub junta só o que está nesta pasta. */
const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

async function preparar(page: Page) {
  await page.evaluate(
    ({ itens, prova, ponto }) => {
      window.memoria.drive = {
        items: itens,
        total_bytes: 0,
        trash_bytes: 0,
        uploads_available: true,
      };
      window.memoria.sugestoesDeProva = prova;
      window.memoria.resumoDaReuniao = {
        revision: 1,
        version: 1,
        status: "pronto",
        points: [{ texto: "A proposta será revisada antes do próximo encontro.", falas: [ponto] }],
        availability: "disponivel",
        estimated_cents: 1,
        parts: 1,
      };
    },
    {
      itens: [arquivo(curta, "Reunião sintética curta"), arquivo(ausente, "Reunião ausente")],
      prova: sugestoes,
      ponto: fala,
    },
  );
}

async function abrirNoDrive(page: Page, nome: string) {
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: nome, exact: true }).click();
}

const buttons=(p:Page,name:string)=>p.getByRole("button",{name,exact:true}).first();
const screens=["tarefas","notas","estudos","financas","reunioes","cofre","conexoes","clickup","captura","busca","avisos","conta"] as const;
for(const screen of screens.filter(v=>["conta","captura"].includes(v))) test("Varredura · "+screen,async({page,app,casca},info)=>{
 const mac=info.project.name.startsWith("mac-");
 test.skip(!mac && (screen==="reunioes")!==(casca==="memoria"));
 test.setTimeout(70000);
 page.setDefaultTimeout(7500);
 await page.emulateMedia({reducedMotion:"reduce"});
 const b=(name:string)=>buttons(page,name);
 const dialog=page.getByRole("dialog").last();
 const shot=async(name:string,down=false)=>{
  for(const theme of ["claro","grafite"]) {
    await page.emulateMedia({colorScheme:theme==="claro"?"light":"dark",reducedMotion:"reduce"});
    await page.evaluate(async t=>{document.documentElement.dataset.mcTheme=t;await document.fonts.ready;},theme);
    for(const [width,height] of [[1440,900],[1024,768],[900,600]] as const){
      await page.setViewportSize({width,height});
      await page.mouse.move(width-1,0);
      await page.evaluate(async ([bottom,scene])=>{
        const el=document.querySelector('dialog[open]');
        const content=el?.querySelector('.dialogo-corpo');
        const box=(content && content.scrollHeight>content.clientHeight+2)?content:el;
        if (scene==="conta-suporte")document.querySelector(".conta-suporte")?.scrollIntoView({block:"center"});
        else if (scene==="conexoes")document.querySelector('.conexoes-painel')?.scrollIntoView({block:"center"});
        else if (box) box.scrollTop=bottom?box.scrollHeight:0;
        else window.scrollTo(0,bottom?document.documentElement.scrollHeight:0);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      },[down,name] as const);
      const path=resolve(process.cwd(),"../../test-results/fidelidade/MS-37",mac?"Mac":"Site",name+"-"+theme+"-"+width+".png");
      await page.screenshot({path,animations:"disabled"});
      const label = ({"financas-novo":"Salvar","cofre":"Ver proteção","clickup-conta":"Atualizar agora"} as Record<string,string>)[name];
      if (label) {
        const hit=await page.getByRole("button",{name:label,exact:true}).first().evaluate(el=>{
          const rect=el.getBoundingClientRect();
          return [rect.left+8,rect.left+rect.width/2,rect.right-8].every(x=>[rect.top+10,rect.bottom-10].every(y=>el.contains(document.elementFromPoint(x,y))));
        });
        expect.soft(hit,name+" "+theme+" "+width+" "+label).toBe(true);
      }
      expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),name+theme+width).toBeLessThanOrEqual(0);
      expect.soft(await page.locator("dialog[open]").evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)),name+theme+width).toEqual([]);
    }
  }
  await page.setViewportSize({width:1440,height:900});
 };
 const now=new Date(),when=new Date(+now+3600000).toISOString();
 const notices={agora:now.toISOString(),fuso:"America/Sao_Paulo",historico:[],naoVistos:0,
  proximos:[["tarefa","Confirmar o horário da oficina"],["compromisso","Encontro de leitura"],["contaapagar","Internet"]].map(([tipo,titulo])=>({tipo,titulo,id:crypto.randomUUID(),item:crypto.randomUUID(),version:1,horario:when,devido:when,adiado:false,atrasado:false,visto:false})),
  tipos:[{tipo:"tarefa",rotulo:"Tarefas",ligado:true},{tipo:"compromisso",rotulo:"Compromissos",ligado:true},{tipo:"contaapagar",rotulo:"Contas a pagar",ligado:true}]};
 const fake:Record<string,unknown>={};
 if(screen==="avisos")fake.centralDeAvisos=notices;
 if(screen==="captura")fake.capturas={pendentes:["Conferir a quantidade de material para a oficina de sábado","Medir a estante antes da próxima reunião"].map((text,i)=>({text,id:id(i+10),version:1,created_at:"2026-03-18T14:00:00Z"})),arquivadas:[],convertidas:[],mais:false};
 if(screen==="cofre")fake.situacaoDoCofre={state:"empty"};
 if(screen==="clickup"||screen==="conexoes"){
   fake.contasConectadas={servicos:[CLICKUP],conectando:[],conexoes:screen==="clickup"?[]:[CONTA]};
   fake.catalogoClickUp=COM_TAREFAS;
 }
 if(mac){
  if(screen==="notas"){fake.cadernos={items:[],quick_total:0,total:0};fake.notas={items:[],mais:false}}
  await page.addInitScript(data=>{
    let webkit:unknown;
    Object.defineProperty(window,"webkit",{configurable:true,get:()=>webkit,set:v=>{
     const port=v.messageHandlers.ponte,send=port.postMessage.bind(port);
     port.postMessage=(m:{type:string;name:string})=>m.type==="consultar" && data[m.name]?Promise.resolve({contract:"ponte-mac/v1",ok:true,data:data[m.name]}):send(m);
     webkit=v;
    }});
  },fake);
 }else if(casca==="next"){
   for(const [name,data] of Object.entries(fake))if(name!=="situacaoDoCofre")await page.route("**/api/v1/consultas/"+name+"**",r=>r.fulfill({json:{data}}));
   const login=await page.request.post("/api/entrar",{headers:{origin:server.origem},data:{email:account.email,senha:account.senha}});
   expect(login.ok()).toBe(true);
 }
 if(screen==="reunioes"){
  await app.abrir();await preparar(page);await abrirNoDrive(page,"Reunião sintética curta");
  await expect(page.getByRole("heading",{name:"Reunião sintética curta"})).toBeVisible();
  await page.waitForTimeout(350);await shot(screen);
  if(await b("Revisar tarefas").isVisible()){
    await b("Revisar tarefas").click();await dialog.getByRole("checkbox",{name:"Enviar a proposta revisada"}).check();await shot("reunioes-revisao");await shot("reunioes-fim",true);
  }return;
 }
 const route=({conta:"ajustes",conexoes:"ajustes/conexoes",clickup:"ajustes/conexoes",captura:"capturas",busca:"tarefas",avisos:"tarefas"} as Record<string,string>)[screen]??screen;
 await page.goto("/"+route);
 await expect(page.getByRole("heading").first()).toBeVisible();
 await page.waitForTimeout(400);
 switch(screen){
 case "tarefas":{
  await b("Adicionar tarefa").click();await dialog.getByLabel("O que você precisa fazer?").fill("Confirmar as medidas da estante da sala de leitura");
  await dialog.getByLabel("Prazo").selectOption("hoje");await shot("tarefas-nova");
  await b("Salvar tarefa").click();await b("Voltar às tarefas").click();await expect(b("Confirmar as medidas da estante da sala de leitura")).toBeVisible();await shot(screen);break;}
 case "notas":{
  await expect(page.locator(".notas").first()).toBeVisible();await shot("notas-vazia");
  if(!mac){await b("Nova nota").click();await page.getByRole("textbox",{name:"Título"}).fill("Caderno de referências");
  const text=page.getByRole("textbox",{name:"Texto da nota"});await text.click();await page.keyboard.type("Separar as fotografias da oficina e confirmar o roteiro de sexta.");
  await expect(notaSalva(page)).toBeVisible({timeout:15000});await shot(screen);}break;}
 case "estudos":{
  await shot(screen);await b("Novo curso").click();await expect(dialog).toBeVisible();await shot("estudos-novo");await dialog.getByLabel("Nome do curso").fill("Fotografia de paisagem");await dialog.getByLabel("Criar caderno").uncheck();
 await dialog.getByRole("button",{name:"Criar",exact:true}).click();await expect(b("Nova matéria")).toBeVisible();await shot("estudos-curso");break;}
 case "financas":{
  await shot(screen);await b("Novo lançamento").click();await expect(dialog).toBeVisible();await shot("financas-novo");await shot("financas-fim",true);break;}
 case "cofre":{
  await expect(page.getByRole("heading",{name:"Cofre bloqueado"})).toBeVisible();await shot(screen);await b("Configurar Cofre").click();await expect(page.getByLabel("Senha do Cofre",{exact:true})).toBeVisible();await shot("cofre-criar");await shot("cofre-fim",true);break;}
 case "conexoes":{
  const connected=page.getByRole("button",{name:/ClickUp · Conta sintética/});await expect(connected).toBeVisible();await shot(screen);
  await connected.click();await expect(b("Atualizar agora")).toBeVisible();await shot("clickup-conta");await page.getByText("Filtrar por espaço ou lista").click();await expect(page.getByRole("checkbox",{name:"Entregas"})).toBeChecked();await shot("clickup-fim",true);break;}
 case "clickup":{
  await b("Conectar serviço").click();await dialog.getByRole("button",{name:"ClickUp",exact:true}).click();await expect(b("Conectar e trazer minhas tarefas")).toBeVisible();await shot("clickup-chave");break;}
 case "captura":{
  await shot("captura-lista-fim",true);await b("Capturar").click();await dialog.getByLabel("O que você quer guardar?").fill("Separar o material da oficina de sábado");await b("Escolher destino").click();await dialog.getByRole("button",{name:"Tarefa",exact:true}).click();await expect(b("Destino: Tarefa")).toBeVisible();await shot("captura-tarefa");break;}
 case "busca":await b("Buscar").click();await expect(page.getByRole("combobox",{name:"Buscar no aplicativo"})).toBeVisible();await page.waitForTimeout(150);await shot(screen);break;
 case "avisos":await page.getByRole("button",{name:/^Avisos(?:,|$)/}).click();await expect(dialog).toBeVisible();await page.waitForTimeout(200);await shot(screen);break;
 case "conta":await expect(page.locator(".conta-suporte")).toBeVisible();await shot("conta-suporte");break;
 }
});
