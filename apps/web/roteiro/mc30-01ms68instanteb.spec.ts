// capturas: mc30-01ms68instanteb --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
import type {Locator} from "@playwright/test"
const TITULO = "Enviar a proposta para a Ana";

const bloco = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Tarefas de hoje" }) });
const linhas = (page: Page) => bloco(page).getByRole("listitem");
const caixa = (page: Page, titulo = TITULO) => bloco(page).getByRole("checkbox", { name: titulo });
const adicionar = (page: Page) => page.getByRole("button", { name: "Adicionar tarefa" }).first();
const campo = (janela: Locator) => janela.getByLabel("O que você precisa fazer?");
const prazo = (janela: Locator) => janela.getByLabel("Prazo");
const salvar = (janela: Locator) => janela.getByRole("button", { name: "Salvar tarefa" }).click();
const salva = (page: Page) => page.getByRole("dialog", { name: "Tarefa salva" });
const voltar = async (page: Page) => {
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(salva(page)).toBeHidden();
};

async function abrirJanela(page: Page) {
  await adicionar(page).click();
  return page.getByRole("dialog", { name: "Nova tarefa" });
}

async function criar(page: Page, titulo = TITULO, escolha = "hoje") {
  const janela = await abrirJanela(page);
  await campo(janela).fill(titulo);
  await prazo(janela).selectOption(escolha);
  await salvar(janela);
  await expect(salva(page)).toBeVisible();
  await voltar(page);
}

test("o Painel atende o clique na caixa e no título durante a entrada",async({app,page})=>{
 await page.setViewportSize({width:1440,height:1500})
 await page.emulateMedia({reducedMotion:'no-preference'})
 await app.abrir()
 await criar(page,"Primeira")
 const nav=(href:string)=>page.locator('.menu a[href="'+href+'"]').first()
 await page.evaluate(()=>{
  const presses:unknown[]=[]
  document.addEventListener("pointerdown",event=>{
   if(!(event.target instanceof Element))return
   if(!event.target.closest('main'))return
   presses.push([event.target.className,document.documentElement.dataset.mcTroca,document.querySelector("#conteudo")?.getAnimations().map(a=>a.currentTime)])
  },true)
  Object.assign(window,{presses})
 })
 for (const kind of ['caixa','caixa','titulo']) {
  await nav('/tarefas').click()
  await expect(nav('/tarefas')).toHaveAttribute('aria-current','page')
  await expect(page.locator("html[data-mc-troca]")).toHaveCount(0)
  await nav('/').click()
  const point=await page.evaluate(async kind=>{
   const until=performance.now()+4000
   do{
    await new Promise(requestAnimationFrame)
    const title=Array.from(document.querySelectorAll(".item-lista-titulo")).find(el=>el.textContent==="Primeira")
    const target=kind==="titulo"?title:title?.closest("li")?.querySelector("label")
    if(location.pathname!=="/" || !target || getComputedStyle(target).visibility!=="visible")continue
    const r=target.getBoundingClientRect()
    if(r.width===0)continue
    const x=kind==="titulo"?r.x+0.5:r.right-1, y=r.y+r.height/2
    return {x,y,kind,hit:target.contains(document.elementFromPoint(x,y)),phase:document.documentElement.dataset.mcTroca}
   }while(performance.now()<until)
   throw Error("Não apareceu")
  },kind)
  await page.mouse.click(point.x,point.y)
  medir({point,down:await page.evaluate(()=>(window as unknown as {presses:unknown[]}).presses.splice(0))})
  expect(point.hit).toBe(true)
  if(kind==="titulo")await expect(page.getByRole("dialog",{name:"Detalhes da tarefa"})).toBeVisible()
  else await expect(caixa(page,"Primeira")).toBeChecked({checked:medidas.length===1})
 }
})
