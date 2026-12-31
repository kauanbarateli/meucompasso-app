// capturas: mc30-01ms68gestosfim --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
const theme=async(page:Page,t:string)=>{await page.emulateMedia({colorScheme:t==="grafite"?"dark":"light"});await page.evaluate(async t=>{document.documentElement.setAttribute("data-mc-theme",t);await document.fonts.ready},t)}
test("cliques rápidos",async({page,app})=>{
await page.emulateMedia({reducedMotion:"no-preference"})
await app.abrir()
const nav=(href:string)=>page.locator('.menu a[href="'+href+'"]').first()
await nav("/tarefas").click()
await expect(nav("/tarefas")).toHaveAttribute("aria-current","page")
await page.waitForTimeout(600)
await page.evaluate(()=>{
 const trace:unknown[]=[]
 Object.assign(window,{trace})
 const describe=(el:Element|null)=>[el?.nodeName,el?.className,el?.closest('a')?.getAttribute("href")]
 for(const name of ["pointerdown","pointerup","click"])document.addEventListener(name,(e)=>{
 const m=e as MouseEvent
 trace.push([name,Math.round(performance.now()),document.documentElement.hasAttribute("data-mc-troca"),location.pathname,describe(m.target as Element),describe(document.elementFromPoint(m.clientX,m.clientY)),m.clientX,m.clientY])
 },true)
 new MutationObserver(()=>trace.push(["troca",Math.round(performance.now()),location.pathname,document.documentElement.hasAttribute("data-mc-troca")])).observe(document.documentElement,{attributeFilter:["data-mc-troca"]})
})
medir(await page.evaluate(()=>({scoped:"startViewTransition" in Element.prototype})))
for(const delay of [0,0,0,10,25,60,150]){
 const coords=await Promise.all(["/agenda","/projetos"].map(async url=>{const r=(await nav(url).boundingBox())!;return [r.x+r.width/2,r.y+r.height/2] as const}))
 await page.mouse.click(...coords[0]!)
 if(delay)await page.waitForTimeout(delay)
 await page.mouse.click(...coords[1]!)
 await page.waitForTimeout(590)
 medir({delay,url:page.url(),trace:await page.evaluate(()=>(window as unknown as {trace:unknown[]}).trace.splice(0))})
 expect(new URL(page.url()).pathname).toBe("/projetos")
 await nav("/tarefas").click()
 await page.waitForTimeout(530)
}
})

test("O Painel entra uma vez e as preferências suprimem os gestos",async({page,app})=>{
 test.setTimeout(65000)
 await page.emulateMedia({reducedMotion:"no-preference"})
 await page.addInitScript(()=>{
  const events:unknown[]=[]
  const native=Element.prototype.animate
  Element.prototype.animate=function(...args:Parameters<Element["animate"]>){
   const a=native.apply(this,args)
   const timing=a.effect?.getTiming()
   events.push({id:this.getAttribute("data-bloco")??String(this.className),duration:timing?.duration,delay:timing?.delay})
   return a
  }
  document.addEventListener("animationstart",e=>events.push({id:e.animationName}))
  Object.assign(window,{eventsOfPanel:events})
 })
 await app.abrir()
 const events=()=>page.evaluate(()=>(window as unknown as {eventsOfPanel:{id:string,duration?:number,delay?:number}[]}).eventsOfPanel.slice())
 const linked=page.locator('.habitos-do-painel')
 const create=linked.getByRole('button',{name:'Novo hábito'})
 await expect(create).toBeVisible()
 await page.waitForTimeout(550)
 const first=await events()
 const title=(items:typeof first)=>items.filter(e=>e.id.includes("painel-cabecalho"))
 medir({first})
 expect(title(first)).toHaveLength(1)
 const nav=(href:string)=>page.locator('.menu a[href="'+href+'"]').first()
 await nav('/tarefas').click()
 await expect(nav('/tarefas')).toHaveAttribute('aria-current','page')
 await expect(page.locator("html[data-mc-troca]")).toHaveCount(0)
 await nav('/').click()
 await expect(create).toBeVisible()
 await page.waitForTimeout(550)
 medir({return:await events()})
 expect(title(await events())).toHaveLength(1)
 await linked.hover()
 await page.waitForTimeout(230)
 const dy=await linked.evaluate(el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).m42)
 medir({dy})
 expect(dy).toBe(-2)
 await create.click()
 const cancel=page.getByRole('dialog').getByRole('button',{name:'Cancelar'})
 await cancel.hover()
 const press=async()=>{
  await page.mouse.down()
  await page.waitForTimeout(170)
  const scale=await cancel.evaluate(el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).m11)
  await page.mouse.up()
  await page.waitForTimeout(220)
  return scale
 }
 const scale=await press()
 medir({scale,close:await events()})
 expect(scale).toBeCloseTo(.97,2)
 await page.emulateMedia({reducedMotion:"reduce"})
 await create.click()
 await cancel.hover()
 const reduced=await press()
 medir({reduced,final:await events()})
 expect(reduced).toBe(1)
})
