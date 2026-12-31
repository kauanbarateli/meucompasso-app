import { test,expect } from "@playwright/test";
import {resolve} from "node:path";
for (const tema of ["claro","grafite"]) {
 test("texto na tarefa da janela em "+tema, async({page})=>{
  await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark",reducedMotion:"reduce"});
  await page.setViewportSize({width:1280,height:782});
  await page.goto("/");
  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await page.evaluate(t=>document.documentElement.dataset.mcTheme=t,tema);
  await page.getByRole("button",{name:"Adicionar tarefa"}).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill("Ainda por salvar");
  const pergunta=page.locator(".casca-descarte");
  const foto=async(estado:string)=>page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/"+tema+"-"+estado+".png"),animations:"disabled",caret:"hide"});
  for(const numero of [1,2,3]){
   const inicio=await page.evaluate(async (numero)=>{return window.dispatchEvent(new Event('casca:largar', { cancelable: true }));},numero);
   expect(inicio).toBe(false);
   await expect(pergunta).toBeVisible();
   if(numero===1)await foto("pergunta");
   await pergunta.getByRole("button",{name:"Continuar editando"}).click();
   await expect(pergunta).toHaveCount(0);
   await expect(campo).toHaveValue("Ainda por salvar");
   await expect(campo).toBeFocused();
   if(numero===1)await foto("retomada");
   await page.evaluate(async(numero)=>{
     window.escolha = 'pendente';
     (async()=>{return await new Promise((d) => window.addEventListener('casca:decidido', (e) => d(e.detail), { once: true }));})().then(v=>window.escolha=v);
   },numero);
   const estado=await page.evaluate(()=>window.escolha);
   expect(estado).toBe('pendente');
  }
 });
}
