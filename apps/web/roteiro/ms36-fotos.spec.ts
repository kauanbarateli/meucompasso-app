// capturas: mc30-01ms36opcoes --project=next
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
const foto="/api/v1/capas/240727";
const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 400" width="260" height="400"><defs><linearGradient id="d" x2="0" y2="1"><stop stop-color="#ffd59d"/><stop offset="1" stop-color="#ec6941"/></linearGradient></defs><rect width="260" height="400" fill="url(#d)"/><circle cx="163" cy="252" r="66" fill="#ffeaba"/><path fill="#28697b" d="M0 254q60 16 130 0t130 0v150H0"/><path d="M0 300Q35 281 110 302T260 288V400H0" fill="#0c3748"/><path d="M114 295l33-84 1 84z" fill="#fff9dd"/><path d="M150 295v-58l24 58zM110 300h67l-10 8h-50" fill="#ed9764"/><path d="M0 356Q30 344 94 363T260 350v50H0" fill="#081f2e"/><g text-anchor="middle" fill="#102532"><text font-family="serif" font-weight="bold" font-size="40" x="130" y="64">A casa</text><text font-family="serif" font-weight="bold" font-size="40" x="130" y="103">das marés</text><text font-family="sans-serif" font-size="16" x="130" y="145">ELISA FONTES</text></g></svg>`;
test("Projeto, disponibilidade da busca e carregamento atrasado",async({page})=>{
 test.setTimeout(170000);
 await page.clock.install({time:new Date()});
 let espera=false,soltar!:()=>void;
 const trava = new Promise<void>(ok=>{soltar=ok});
 let buscas=0;
 await page.route("**/api/v1/consultas/resumoDaBiblioteca",async route=>{
  const response=await route.fetch();
  const body=await response.json();
  body.data.busca_de_capas=true;
  await route.fulfill({response,json:body});
 });
 await page.route("**/api/v1/consultas/procurarCapas",async route=>{
  buscas++;
  await route.fulfill({json:{data:buscas===1?{situacao:"indisponivel",capas:[]}:buscas===2?{situacao:"ok",capas:[]}:{situacao:"ok",capas:[{title,author:"Elisa Fontes",year:2026,cover_id:240727,preview:foto}]}}});
 });
 await page.route("**/api/v1/capas/*",async r=>{if(espera)await trava; await r.fulfill({contentType:"image/svg+xml",body:svg});});
 await open(page);
 const btn=(name:string)=>page.getByRole("button",{name,exact:true}).first();
 await btn("Adicionar livro").click();
 const cadastro=page.getByRole("dialog",{name:"Adicionar livro"});
 await cadastro.getByLabel("Título").fill(title);
 await cadastro.getByLabel("Autor",{exact:true}).fill("Elisa Fontes");
 await cadastro.getByLabel("Página atual").fill("84");
 expect(buscas).toBe(0);
 await btn("Buscar capas").press("Enter");
 await expect(cadastro.getByText("Não foi possível buscar as capas. Tente de novo.")).toBeVisible();
 await btn("Buscar capas").click();
 await expect(cadastro.getByText("Nenhuma capa encontrada.")).toBeVisible();
 await btn("Buscar capas").click();
 const opcao=cadastro.getByRole("button",{name:/Escolher capa/});
 await expect(opcao).toBeEnabled();
 await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/busca-claro-1440.png"),animations:"disabled"});
 await opcao.press("Enter");
 espera=true;
 await btn("Adicionar ao painel").click();
 await expect(cadastro).toBeHidden();
 const exemplar=page.locator(".biblioteca-exemplar").first();
 await expect(exemplar).toBeVisible();
 await expect(exemplar.locator("img")).toHaveAttribute("data-pronta","false");
 await expect(exemplar.locator("svg")).toBeVisible();
 const antes=await exemplar.boundingBox();
 soltar();
 await expect(exemplar.locator("img")).toHaveAttribute("data-pronta","true");
 expect(await exemplar.boundingBox()).toEqual(antes);
 await page.setViewportSize({width:1024,height:768});
 const select=page.getByLabel("Vincular a um projeto");
 await select.selectOption({label:"Clube de leitura"});
 await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/vincular-claro-1024.png"),animations:"disabled"});
 await btn("Vincular").click();
 await expect(btn("Desvincular de Clube de leitura")).toBeVisible();
 await btn("Ver em tabela").press("Space");
 await expect(btn("Ocultar tabela")).toBeVisible();
 await page.locator(".biblioteca-ritmo").evaluate(el=>el.scrollIntoView({block:"center"}));
 await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/ritmo-claro-1024.png"),animations:"disabled"});
});
