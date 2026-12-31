// capturas: mc30-01ms68cliquesb --project=memoria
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
 await nav("/tarefas").click()
 await page.waitForTimeout(530)
}
})
