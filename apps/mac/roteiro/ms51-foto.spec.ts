import { test,expect } from "@playwright/test";
import {resolve} from "node:path";
for(const estado of ["com","sem","ausente","falha"])test("MS-51 · foto na configuração · "+estado,async({page})=>{
  await page.setViewportSize({width:1024,height:768});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/primeiro-acesso?configuracao=nova");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(btn("Vamos começar")).toBeVisible();
  await page.evaluate(estado=>{
    if(estado!=="com")window.memoria.armazenamentoDeProva=estado==="sem"?"desligado":estado==="ausente"?"sem_sinal":"falha";
    const win=window as any;
    const bridge=win.webkit.messageHandlers.ponte;
    const original=bridge.postMessage.bind(bridge);
    win.sinais=[];
    bridge.postMessage=async (arg:any)=>{
      if(arg.type!=="consultar"||arg.name!=="capaDoPainel")return original(arg);
      try{
        const resp=await original(arg);
        win.sinais.push(resp?.ok===false?"falha":resp?.data?.photo_available??"ausente");
        return resp;
      }catch(e){
        win.sinais.push("falha");
        throw e;
      }
    };
  },estado);
  await btn("Vamos começar").press("Enter");
  await expect(page.getByLabel("Nome para a saudação")).toBeVisible();
  await expect(page.getByText("Escolha o nome que aparece na saudação.",{exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as any).sinais.length)).toBeGreaterThan(0);
  const sinais=await page.evaluate(()=>(window as any).sinais);
  console.log("MEDIDAS "+JSON.stringify({estado,sinais}));
  expect(sinais).toContain(estado==="com"?true:estado==="sem"?false:estado);
  const frase=page.getByText("A foto fica visível só na sua conta.");
  if(estado==="com"){
    await expect(btn("Adicionar foto")).toBeVisible();
    await expect(frase).toBeVisible();
  }else{
    await expect(btn("Adicionar foto")).toHaveCount(0);
    await expect(frase).toHaveCount(0);
  }
  for (const tema of ["claro","grafite"]){
    await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark",reducedMotion:"reduce"});
    await page.evaluate(async tema=>{
      document.documentElement.dataset.mcTheme=tema;
      await document.fonts.ready;
    },tema);
    const imagem=page.locator(tema==="grafite"?".moldura-gravura .moldura-noite":".moldura-gravura .moldura-dia");
    await expect(imagem).toBeVisible();
    await imagem.evaluate((img:HTMLImageElement)=>img.decode());
    await page.setViewportSize({width:1024,height:1100});
    await page.evaluate(()=>{document.querySelector(".moldura-coluna")?.scrollTo(0,0);window.scrollTo(0,0);});
    await expect(btn("Continuar")).toBeInViewport();
    await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/mac-"+estado+"-"+tema+"-1024.png"),animations:"disabled",caret:"hide"});
  }
  await btn("Usar só o nome").click();
  await expect(page.getByRole("heading",{name:"O que você quer ver?"})).toBeVisible();
});
