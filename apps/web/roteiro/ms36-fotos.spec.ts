// capturas: mc30-01ms36depois --project=next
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
test("Capas · busca, mesma imagem e gravura de reserva",async({page})=>{
  test.setTimeout(150000);
  await page.clock.install({time:new Date()});
  let ligada=false,erro=false;
  let buscas=0;
  await page.route("**/api/v1/consultas/resumoDaBiblioteca",async route=>{
    const response=await route.fetch();
    const body=await response.json();
    if(ligada)body.data.busca_de_capas=true;
    await route.fulfill({response,json:body});
  });
  await page.route("**/api/v1/consultas/procurarCapas",async route=>{
    buscas++;
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({title,author:"Elisa Fontes"});
    await route.fulfill({json:{data:{situacao:"ok",capas:[{title,author:"Elisa Fontes",year:2026,cover_id:240727,preview:foto}]}}});
  });
  await page.route("**/api/v1/capas/*",async route=>{if(erro)await route.fulfill({status:404});else await route.fulfill({contentType:"image/svg+xml",body:svg})});
  await open(page);
  await add(page,"As ilhas do sul","Rui Amaral","");
  await add(page,"Desenho e silêncio","Caio Neves","40");
  expect(buscas).toBe(0);
  ligada=true;
  await page.reload();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await expect(page.locator(".biblioteca-exemplar")).toHaveCount(2);
  await add(page,title,"Elisa Fontes","84",true);
  expect(buscas).toBe(1);
  const img=page.locator(".biblioteca-foto");
  await expect(img).toHaveAttribute("src",foto);
  await expect(img).toBeVisible();
  await expect(page.locator(".biblioteca-impressao")).toHaveCount(3);
  await views(page);
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute("src",foto);
  await page.goto("/biblioteca");
  await page.getByRole("button",{name:title,exact:true}).click();
  await expect(img).toHaveAttribute("src",foto);
  await expect(img).toBeVisible();
  const medida=await img.locator("..").boundingBox();
  erro=true;
  await page.goto("/biblioteca");
  await page.getByRole("button",{name:title,exact:true}).click();
  await expect(img).toHaveAttribute("data-pronta","false");
  await expect(page.locator(".biblioteca-impressao svg")).toBeVisible();
  expect(await img.locator("..").boundingBox()).toEqual(medida);
  await page.getByRole("button",{name:"Editar "+title}).click();
  await page.getByRole("button",{name:"Usar capa ilustrada"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"Salvar",exact:true}).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(img).toHaveCount(0);
});
test("Sessão · teclado, pausar, fechar, voltar e registrar",async({page})=>{
  test.setTimeout(180000);
  await page.clock.install({time:new Date()});
  await open(page);
  await add(page,title,"Elisa Fontes","84");
  await add(page,"Desenho e silêncio","Caio Neves","40");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const modal=page.getByRole("dialog",{name:"Sessão de leitura"});
  await button("Iniciar leitura").press("Enter");
  const livros=modal.getByLabel("Escolha o livro");
  await expect(livros).toBeFocused();
  await livros.selectOption({label:title+" · Elisa Fontes"});
  await shots(page,"escolha",false);
  await button("Começar").press("Enter");
  await expect(button("Pausar")).toBeFocused();
  await expect(modal.getByRole("heading",{name:title})).toBeVisible();
  await expect(modal.getByRole("timer")).toHaveText(/00:00:0[1-9]|00:00:[1-5][0-9]/);
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(button("Voltar à leitura")).toBeFocused();
  await page.reload();
  await button("Voltar à leitura").press("Enter");
  await expect(button("Pausar")).toBeFocused();
  await expect(modal.getByRole("timer")).toHaveText(/00:00:0[1-9]|00:00:[1-5][0-9]/);
  await shots(page,"sessao",false);
  await button("Pausar").press("Space");
  await expect(button("Retomar")).toBeFocused();
  const parado=await modal.getByRole("timer").innerText();
  await shots(page,"pausa",false);
  await page.keyboard.press("Escape");
  await page.reload();
  await button("Voltar à leitura").press("Enter");
  await expect(button("Retomar")).toBeFocused();
  await expect(modal.getByRole("timer")).toHaveText(parado);
  await expect(button("Retomar")).toBeEnabled();
  await button("Retomar").press("Enter");
  await expect(button("Pausar")).toBeEnabled();
  await expect(modal.getByRole("timer")).not.toHaveText(parado);
  await button("Terminar").press("Enter");
  const pag=modal.getByLabel("Em que página você parou?");
  await expect(pag).toBeFocused();
  await pag.fill("241");
  await button("Salvar leitura").click();
  await expect(modal.getByRole("alert")).toContainText("total do livro");
  await pag.fill("112");
  await modal.getByLabel("Minutos lidos").fill("25");
  await shots(page,"fim",false);
  await page.keyboard.press("Escape");
  await expect(button("Continuar editando")).toBeFocused();
  await button("Continuar editando").click();
  await expect(pag).toHaveValue("112");
  await button("Salvar leitura").press("Enter");
  await expect(modal).toBeHidden();
  await expect(page.getByText("Página 112 de 240",{exact:true})).toBeVisible();
  await expect(page.getByText("25 min de leitura",{exact:true})).toBeVisible();
  await expect(button("Iniciar leitura")).toBeVisible();
});
