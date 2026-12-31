// capturas: mc30-01ms36antes --project=next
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
test("Antes · Biblioteca e Painel",async({page})=>{
  test.setTimeout(120000);
  await open(page);
  await add(page,"As ilhas do sul","Rui Amaral","");
  await add(page,"Desenho e silêncio","Caio Neves","40");
  await add(page,title,"Elisa Fontes","84");
  await views(page);
});
