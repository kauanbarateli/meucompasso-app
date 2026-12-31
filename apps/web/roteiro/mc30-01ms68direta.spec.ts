// capturas: mc30-01ms68direta --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
const theme=async(page:Page,t:string)=>{await page.emulateMedia({colorScheme:t==="grafite"?"dark":"light"});await page.evaluate(async t=>{document.documentElement.setAttribute("data-mc-theme",t);await document.fonts.ready},t)}
import {semear} from "./habitos-dados.ts"
import {mkdirSync,writeFileSync} from "node:fs"
async function record(page:Page,name:string,action:()=>Promise<void>){
 const client=await page.context().newCDPSession(page)
 const times:number[]=[]
 mkdirSync(pasta,{recursive:true})
 client.on("Page.screencastFrame",({data,metadata,sessionId})=>{
  void client.send("Page.screencastFrameAck",{sessionId}).catch(()=>{})
  if(times.length>=80)return
  writeFileSync(resolve(pasta,name+"-"+String(times.length).padStart(3,"0")+".png"),Buffer.from(data,"base64"))
  times.push(metadata.timestamp??Date.now()/1000)
 })
 await client.send("Page.startScreencast",{format:"png",maxWidth:1088,maxHeight:680,everyNthFrame:1})
 try{
  await page.waitForTimeout(260)
  await action()
  await page.waitForTimeout(600)
 }finally{
  await client.send("Page.stopScreencast")
  await client.detach()
  medir({name,times})
 }
 expect(times.length).toBeGreaterThan(2)
}
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true})
test.beforeEach(async({page})=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"))
 await page.emulateMedia({colorScheme:"light",reducedMotion:"no-preference"})
 await page.setViewportSize({width:1440,height:900})
})
const rest=async(page:Page)=>{await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(620)}
test("Página, Painel e hábito",async({page,app})=>{
 await app.abrir()
 await app.tarefaDeOntem("Revisar o orçamento da oficina")
 await app.tarefaDeOntem("Separar material para o curso")
 await semear(page)
 await record(page,"03-carga",async()=>{
  await page.goto("/?panorama=completo")
  await expect(page.locator(".habitos-andamento")).toBeVisible()
 })
 const habit=page.locator(".habito-no-painel").filter({hasText:"Caminhar"}).first()
 await habit.evaluate(el=>el.scrollIntoView({block:"center"}))
 await rest(page)
 await record(page,"07-habito",async()=>{await habit.click()})
 await page.evaluate(()=>{window.scrollTo(0,0);for(const el of document.querySelectorAll("main,.estrutura,.casca-conteudo"))el.scrollTop=0})
 await rest(page)
 await record(page,"02-troca",async()=>{await page.locator('.menu a[href="/tarefas"]').first().click();await expect(page.locator('.menu [href="/tarefas"]').first()).toHaveAttribute("aria-current","page")})
 const input=page.locator('input[data-comando="tarefas.concluir"]').first()
 await input.scrollIntoViewIfNeeded({timeout:3200})
 await record(page,"07-tarefa",async()=>{await input.click()})
})
