import { test, expect } from "@playwright/test";
import {resolve} from "node:path";
test("o Mac lê a cópia ao reconferir o aceite se a recusa do menu chega durante a nova consulta",async({page},info)=>{
 await page.goto("/?acesso=conectado&consumo=sim&aceite=pendente");
 const aviso=page.getByRole("heading",{name:"Há um texto novo para aceitar"});
 await expect(aviso).toBeVisible();
 const c=await page.evaluateHandle(()=>{
  const p=(window as any).webkit.messageHandlers.ponte;
  const original=p.postMessage;
  let consultas=0;
  const respostas:string[]=[];
  const barreiras=[Promise.withResolvers<void>(),Promise.withResolvers<void>(),Promise.withResolvers<void>()];
  p.postMessage=async(m:any)=>{
    if(m.type!=="consultar"||m.name!=="tarefasDeHoje")return original(m);
    const n=consultas++;
    const r=await original(m);
    respostas[n]=r.ok?"ok":r.error.code;
    if(barreiras[n])await barreiras[n].promise;
    return r;
  };
  return {respostas,soltar:(i:number)=>barreiras[i].resolve()};
 });
 const respostas=()=>c.evaluate(c=>c.respostas);
 await page.getByRole("button",{name:"Já aceitei"}).click();
 await expect.poll(respostas).toEqual(["aceite_pendente"]);
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await expect.poll(respostas).toEqual(["aceite_pendente","aceite_pendente"]);
 await c.evaluate(c=>{window.ponteSimulada.aceitar(); c.soltar(0);});
 await expect.poll(respostas).toEqual(["aceite_pendente","aceite_pendente","ok"]);
 await c.evaluate(c=>c.soltar(1));
 await expect(aviso).toBeVisible();
 expect(await page.evaluate(()=>window.ponteSimulada.pedidos)).not.toContain("enviar");
 await c.evaluate(c=>c.soltar(2));
 try { await expect(aviso).toBeHidden(); } finally {
   console.log("MEDIDAS "+JSON.stringify({n:"cruzada",projeto:info.project.name,coberta:await aviso.isVisible(),envios:await page.evaluate(()=>window.ponteSimulada.pedidos.filter(p=>p==="enviar").length),leituras:await respostas()}));
   if (info.repeatEachIndex===0) await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/"+info.project.name+"-cruzada.png"),scale:"css"});
 }
});
