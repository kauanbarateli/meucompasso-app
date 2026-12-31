// capturas: mc30-01ms68pomarb --project=next
import {subirComCofre} from "./servico-com-cofre.ts"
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
test.use({
  baseURL: async ({ baseURL }, usar, info) => {
    if (info.project.name !== "next") return usar(baseURL);
    const anterior = process.env.ARQUIVOS_SIMULADOS;
    const origem = process.env.APP_ORIGEM;
    process.env.ARQUIVOS_SIMULADOS = "";
    try {
      const servidor = await subirComCofre("start", crypto.randomUUID());
      try {
        process.env.APP_ORIGEM = servidor.origem;
        await usar(servidor.origem);
      } finally {
        await servidor.parar();
      }
    } finally {
      if (anterior === undefined) delete process.env.ARQUIVOS_SIMULADOS;
      else process.env.ARQUIVOS_SIMULADOS = anterior;
      if (origem === undefined) delete process.env.APP_ORIGEM;
      else process.env.APP_ORIGEM = origem;
    }
  },
});
test.beforeEach(async ({ casca, page }, info) => {
  test.skip(
    casca !== "next" || info.project.name !== "next",
    "Cria e relê no servidor sem armazenamento.",
  );
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date());
});

test.beforeEach(async({page})=>{
 test.setTimeout(90000)

 await page.emulateMedia({colorScheme:"light",reducedMotion:"no-preference"})
 await page.setViewportSize({width:1440,height:900})
})
const rest=async(page:Page)=>{await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(620)}
test("Do menu ao projeto com o serviço",async({page,app})=>{
 await app.abrir()
 await page.getByRole("link",{name:"Projetos",exact:true}).click()
 await button(page,"Novo projeto").click()
 const dialog=page.getByRole("dialog",{name:"Novo projeto"})
 await dialog.getByLabel("Nome do projeto").fill("Pomar comunitário")
 await dialog.getByRole("button",{name:"Salvar"}).click()
 await expect(page.getByRole("heading",{name:"Pomar comunitário",level:1})).toBeVisible()
 await expect(page.getByText("Nada vinculado.",{exact:true})).toBeVisible()
 await page.getByRole("button",{name:"Todos os projetos"}).click()
 const menu=button(page,"Menu do projeto Pomar comunitário")
 await expect(menu).toBeVisible()
 await rest(page)
 await record(page,"04-menu",async()=>{await menu.click();await expect(page.getByRole("menuitem",{name:"Abrir",exact:true})).toBeVisible()})
 await page.keyboard.press("Escape")
 const open=button(page,"Abrir projeto Pomar comunitário")
 await open.hover()
 await rest(page)
 await record(page,"09-pasta",async()=>{await open.click();await expect(page.getByText("Nada vinculado.",{exact:true})).toBeVisible()})
})
