// capturas: mc30-01ms68cadenciabase --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
const theme=async(page:Page,t:string)=>{await page.emulateMedia({colorScheme:t==="grafite"?"dark":"light"});await page.evaluate(async t=>{document.documentElement.setAttribute("data-mc-theme",t);await document.fonts.ready},t)}
import {semear} from "./habitos-dados.ts"
test("Painel completo · cadência e estabilidade da abertura",async({page,app})=>{
 test.setTimeout(100000)
 await page.addInitScript(()=>{
 const day=Date.parse("2026-03-18T15:00:00Z")
 window.Date=new Proxy(Date,{construct(target,args){return Reflect.construct(target,args.length?args:[day])},get(target,key){return key==="now"?()=>day:Reflect.get(target,key)}})
})
 await page.emulateMedia({reducedMotion:"no-preference"})
 await app.abrir()
 for(const task of ["Revisar o orçamento da oficina","Separar material para o curso","Conferir a entrega de sementes"])await app.tarefaDeOntem(task)
 await semear(page)
 await page.addInitScript(()=>{
  const moments:number[]=[]
  const events:unknown[]=[]
  const shifts:{time:number,value:number,items:unknown[]}[]=[]
  let start=0
  const record=(time:number)=>{
    if(!start && document.querySelector(".painel-cabecalho"))start=time
    if(start)moments.push(time)
    if(!start||time-start<2300)requestAnimationFrame(record)
  }
  requestAnimationFrame(record)
  const native=Element.prototype.animate
  Element.prototype.animate=function(...args:Parameters<Element["animate"]>){
    const a=native.apply(this,args)
    events.push({id:this.getAttribute("data-bloco")??String(this.className),at:performance.now(),duration:a.effect?.getTiming().duration,delay:a.effect?.getTiming().delay})
    return a
  }
  new PerformanceObserver(list=>{for(const e of list.getEntries()){
   const item=e as PerformanceEntry & {value:number,hadRecentInput:boolean,sources:{node:HTMLElement|null,previousRect:DOMRect,currentRect:DOMRect}[]}
   if(item.hadRecentInput)continue
   shifts.push({time:e.startTime,value:item.value,items:item.sources.map(({node,previousRect,currentRect})=>[node?.closest?.("[data-bloco]")?.getAttribute("data-bloco")??node?.className,previousRect.top,currentRect.top])})
  }}).observe({type:"layout-shift",buffered:true})
  Object.assign(window,{readMotion:()=>({start,moments,events,shifts,cls:shifts.reduce((s,e)=>s+e.value,0),blocks:document.querySelectorAll("[data-bloco]").length})})
 })
 for(const width of [1440,390,1440,390,1440]){
  await page.setViewportSize({width,height:width===1440?900:844})
  await page.goto("/?panorama=completo")
  await expect(page.locator(".habitos-andamento")).toBeVisible()
  await expect(page.getByText("O jardim dos ventos").first()).toBeVisible()
  await page.evaluate(()=>document.fonts.ready)
  await page.waitForTimeout(2450)
  const data=await page.evaluate(()=>(window as unknown as {readMotion:()=>Record<string,unknown>}).readMotion())
  medir({width,...data})
  await page.screenshot({path:resolve(pasta,"cheio-"+width+".png"),animations:"allow"})
 }
})
