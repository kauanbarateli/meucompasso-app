// capturas: mc30-01ms36retorno --project=next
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
test("Retoma em outra aba após fechar a única aba com a sessão em curso e depois com a pausa",async({page,context})=>{
  test.setTimeout(150000);
  await page.clock.install({time:new Date()});
  await open(page);
  await add(page,title,"Elisa Fontes","84");
  const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true}).first();
  async function reabrir(p:Page){
    await p.close();
    const volta=await context.newPage();
    await volta.emulateMedia({reducedMotion:"reduce"});
    await volta.setViewportSize({width:390,height:844});
    await volta.goto(server.origem+"/biblioteca");
    await btn(volta,"Voltar à leitura").click();
    await expect(volta.getByRole("dialog").getByRole("heading",{name:title})).toBeVisible();
    return volta;
  }
  const timer=(p:Page)=>p.getByRole("dialog").getByRole("timer");
  const tempo=async (p:Page)=>(await timer(p).innerText()).split(":").reduce((a,x)=>a*60+Number(x),0);
  await btn(page,"Iniciar leitura").click();
  await btn(page,"Começar").click();
  await expect(timer(page)).toBeVisible();
  await expect.poll(()=>tempo(page)).toBeGreaterThanOrEqual(2);
  const antes=await tempo(page);
  const outra=await reabrir(page);
  expect(await tempo(outra)).toBeGreaterThanOrEqual(antes);
  await expect.poll(()=>tempo(outra)).toBeGreaterThan(antes);
  await btn(outra,"Pausar").click();
  await expect(btn(outra,"Retomar")).toBeEnabled();
  const pausado=await tempo(outra);
  expect(pausado).toBeGreaterThanOrEqual(antes);
  const fim=await reabrir(outra);
  await expect(btn(fim,"Retomar")).toBeEnabled();
  expect(await tempo(fim)).toEqual(pausado);
  await fim.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/reaberta-claro-390.png")});
  await btn(fim,"Terminar").click();
  const pag=fim.getByLabel("Em que página você parou?");
  await pag.fill("31");
  await btn(fim,"Salvar leitura").click();
  await expect(btn(fim,"Confirmar volta")).toBeFocused();
  await expect(pag).toHaveValue("31");
  await fim.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/recuo-claro-390.png")});
  await btn(fim,"Confirmar volta").click();
  await expect(fim.getByRole("dialog")).toHaveCount(0);
  await expect(fim.getByText("Página 31 de 240",{exact:true})).toBeVisible();
  await btn(fim,"Iniciar leitura").click();
  await btn(fim,"Começar").click();
  await btn(fim,"Descartar leitura").click();
  await expect(btn(fim,"Manter leitura")).toBeFocused();
  await btn(fim,"Manter leitura").press("Enter");
  await expect(btn(fim,"Pausar")).toBeEnabled();
  await btn(fim,"Descartar leitura").click();
  await btn(fim,"Descartar leitura").click();
  await expect(fim.getByRole("dialog")).toHaveCount(0);
  await expect(btn(fim,"Iniciar leitura")).toBeVisible();
  await expect(fim.getByRole("list",{name:"Registros de leitura"}).getByRole("listitem")).toHaveCount(2);
});
