// capturas: mc30-01ms68depoisb --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
const theme=async(page:Page,t:string)=>{await page.emulateMedia({colorScheme:t==="grafite"?"dark":"light"});await page.evaluate(async t=>{document.documentElement.setAttribute("data-mc-theme",t);await document.fonts.ready},t)}
test("cantos e ações do Painel",async({page,app})=>{
test.setTimeout(90000)
await page.emulateMedia({reducedMotion:"reduce"})
await app.abrir()
const novo=page.locator(".habitos-do-painel").getByRole("button",{name:"Novo hábito"})
await expect(novo).toBeVisible()
for(const [width,height] of [[1440,900],[900,600],[390,844]] as const){
await page.setViewportSize({width,height})
for(const etapa of ["painel","janela"]){
if(etapa==="janela")await novo.click()
for (const t of ["claro","grafite"]){
 await theme(page,t)
 if(etapa==="painel")await page.evaluate(()=>{window.scrollTo(0,0);for(const e of document.querySelectorAll("main,.estrutura,.casca-conteudo"))e.scrollTop=0})
 if(etapa==="janela")await expect(page.getByRole("dialog")).toBeVisible()
 const id=etapa+"-"+t+"-"+width
 await page.screenshot({path:resolve(pasta,id+".png"),animations:"disabled",scale:"css"})
 medir({id, ...await page.evaluate(()=>({ativo:document.activeElement?.className,largura:document.documentElement.scrollWidth,pecas:[...document.querySelectorAll(".bloco,dialog[open],.dialogo-rodape button,.dialogo input")].map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return [e.className,r.x,r.y,r.width,r.height,s.borderRadius,s.boxShadow]})}))})
}
if(etapa==="janela")await page.keyboard.press("Escape")
}
}
})
