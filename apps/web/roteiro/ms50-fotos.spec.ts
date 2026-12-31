// capturas: mc30-01ms50weboff --project=next
const ligado=false;
import { expect, test, criarConta } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
let server:Awaited<ReturnType<typeof subirComCofre>>;let account:Awaited<ReturnType<typeof criarConta>>;
test.use({baseURL:async({baseURL},use)=>{
  account=await criarConta();
  server=await subirComCofre("start",account.titular);
  try {await use(server.origem)} finally {await server.parar()}
}});
import { resolve } from "node:path";
import type {Page} from "@playwright/test";
const title="A casa das marés";
async function open(page:Page) {
  await page.emulateMedia({reducedMotion:"reduce"});
  const login=await page.request.post("/api/entrar",{headers:{origin:server.origem},data:{email:account.email,senha:account.senha}});
  expect(login.ok()).toBe(true);
  await page.goto("/projetos");
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await page.getByRole("button",{name:"Novo projeto"}).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByLabel("Nome do projeto").fill("Clube de leitura");
  await dialog.getByRole("button",{name:"Salvar",exact:true}).click();
  await expect(dialog).toBeHidden();
  await page.goto("/biblioteca");
  await expect(page.locator("html[data-vigia]")).toBeAttached();
}
async function add(page:Page,name:string,author:string,pages:string,choose=false){
  await page.getByRole("button",{name:"Adicionar livro",exact:true}).first().click();
  const dialog=page.getByRole("dialog",{name:"Adicionar livro"});
  await dialog.getByLabel("Título").fill(name);
  await dialog.getByLabel("Autor",{exact:true}).fill(author);
  await dialog.getByLabel("Total de páginas").fill("240");
  if(pages)await dialog.getByLabel("Página atual").fill(pages);
  if(choose) {
    await dialog.getByRole("button",{name:"Buscar capas"}).click();
    await dialog.getByRole("button",{name:/Escolher capa/}).first().click();
  }else await expect(dialog.getByRole("button",{name:"Buscar capas"})).toHaveCount(0);
  await dialog.getByRole("button",{name:"Adicionar ao painel"}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button",{name,exact:true})).toBeVisible();
}
async function shots(page:Page,screen:string,fullPage=true) {
  await page.evaluate(()=>document.fonts.ready);
  for(const theme of ["claro","grafite"]) for(const width of [1440,1024,390]) {
    await page.setViewportSize({width,height:width===390?844:width===1024?768:900});
    await page.evaluate(t=>{document.documentElement.setAttribute("data-mc-theme",t);window.scrollTo(0,0)},theme);
    medidas.push({screen,theme,width,header:await medir(page)});
    await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/"+screen+"-"+theme+"-"+width+".png"),animations:"disabled",caret:"hide",fullPage});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
}
async function views(page:Page) {
  await expect(page.getByLabel("Vincular a um projeto")).toBeVisible();
  await shots(page,"estante");
  await page.getByRole("button",{name:title,exact:true}).click();
  await expect(page.getByRole("heading",{name:"Detalhes do livro"})).toBeVisible();
  await shots(page,"livro");
  await page.goto("/");
  await expect(page.locator(".biblioteca-painel .biblioteca-botao-capa")).toBeVisible();
  await shots(page,"painel");
}
const nomesDeLeitura = (nomes:string[])=>nomes.filter(n=>/Leitura|biblioteca/i.test(n));
const medir = async(page: import('@playwright/test').Page) => page.locator(".biblioteca-titulo").evaluateAll(headers=>headers.map(h=>{
  const alvo=(node:Element)=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return {left:Math.round(x),top:Math.round(y),width:Math.round(width),height:Math.round(height)};
  };
  return {caixa:alvo(h),botoes:Array.from(h.querySelectorAll('button'),b=>({acao:b.textContent,...alvo(b)})),gap:getComputedStyle(h).gap};
}));
const medidas:unknown[]=[];
test("MS-50 · ações da estante, dos detalhes e do Painel",async({page})=>{
  test.setTimeout(150000);
  const timer=page.getByRole("button",{name:/^(Iniciar leitura|Voltar à leitura)$/,includeHidden:true});
  const eventos:string[]=[];
  page.on("request",pedido=>{
    const path=new URL(pedido.url()).pathname;
    if(path.startsWith("/api/v1/consultas/")) eventos.push(path.split("/").pop()!);
    if(path==="/api/v1/comandos"&&pedido.method()==="POST") eventos.push(pedido.postDataJSON().command);
  });
  await open(page);
  await expect(timer).toHaveCount(0);
  await add(page,title,"Elisa Fontes","84");
  await page.getByRole("button",{name:/^Dispensar: Livro adicionado/}).click();
  await expect(page.getByRole("list",{name:"Registros de leitura"})).toBeVisible();
  await expect(timer).toHaveCount(ligado?1:0);
  if(ligado) {
    await shots(page,"iniciar",false);
    await page.setViewportSize({width:1440,height:900});
    await timer.press("Enter");
    await page.getByRole("button",{name:"Começar",exact:true}).click();
    await page.getByRole("button",{name:"Pausar",exact:true}).click();
    await expect(page.getByRole("button",{name:"Retomar",exact:true})).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(timer).toHaveText("Voltar à leitura");
    await shots(page,"retomar",false);
    expect(eventos).toContain("iniciarSessaoDeLeitura");
    expect(eventos).toContain("pausarSessaoDeLeitura");
  }
  await views(page);
  await expect(timer).toHaveCount(0);
  expect(eventos).toEqual(expect.arrayContaining(["resumoDaBiblioteca","historicoDeLeitura","leituraAtual"]));
  if(!ligado) expect(eventos.filter(n=>/sessaoDeLeitura/i.test(n))).toEqual([]);
  else expect(eventos).toContain("sessaoDeLeitura");
  await test.info().attach("diagnosticos-das-capturas.txt",{body:JSON.stringify({ligado,leitura:nomesDeLeitura(eventos),medidas},null,2),contentType:"text/plain"});
});
