// capturas: mc30-01ms68topoantes --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
const theme=async(page:Page,t:string)=>{await page.emulateMedia({colorScheme:t==="grafite"?"dark":"light"});await page.evaluate(async t=>{document.documentElement.setAttribute("data-mc-theme",t);await document.fonts.ready},t)}
test("Rodapés das janelas no topo",async({page,app})=>{
test.setTimeout(90000)
await page.emulateMedia({reducedMotion:"reduce"})
await app.abrir()
for(const etapa of ["topo","perfis"]){
 await page.setViewportSize({width:1440,height:900})
 await page.getByRole("button",{name:etapa==="topo"?"Imagem do topo":"Personalizar painel",exact:true}).click()
 if(etapa==="perfis"){
  await page.getByRole("button",{name:"Novo perfil",exact:true}).click()
  await page.getByRole("button",{name:"Trabalho",exact:true}).click()
 }
 const dialog=page.getByRole("dialog")
 await expect(dialog).toBeVisible()
 for(const [width,height] of [[1440,900],[900,600],[390,844]] as const){
  await page.setViewportSize({width,height})
  for(const t of ["claro","grafite"]){
   await theme(page,t)
   const id=etapa+"-"+t+"-"+width
   await page.screenshot({path:resolve(pasta,id+".png"),animations:"disabled",scale:"css"})
   medir({id,...await dialog.evaluate(el=>({width:el.scrollWidth-el.clientWidth,radius:getComputedStyle(el).borderRadius,items:[...el.querySelectorAll("button")].filter(b=>/^(Aplicar|Cancelar|Salvar)$/.test(b.innerText.trim())).map(b=>{const r=b.getBoundingClientRect(),s=getComputedStyle(b);return [b.innerText,r.y,r.bottom,r.height,s.borderRadius,s.color,s.backgroundColor]})}))})
  }
 }
 await page.keyboard.press("Escape")
}
})
