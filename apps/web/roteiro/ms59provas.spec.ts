import { expect, test } from "./casca.ts";
import { abrirDestino } from "./abrir-destino.ts";
import type { Page } from "@playwright/test";
import { resolve } from "node:path";

import { subirComCofre } from "./servico-com-cofre.ts";
test.use({baseURL:async({baseURL},use,info)=>{
 if(info.project.name!=="next")return use(baseURL);
 process.env.ARQUIVOS_SIMULADOS="1";
 const server=await subirComCofre("start",crypto.randomUUID());
 const anterior=process.env.APP_ORIGEM;
 process.env.APP_ORIGEM=server.origem;
 try {await use(server.origem);} finally {process.env.APP_ORIGEM=anterior; await server.parar();}
}});
test.beforeEach(async ({page,casca})=>{
 if(casca==="next")await page.clock.setFixedTime(new Date());
});
test("Cada endereço direto do pacote recarrega a subpágina e Voltar devolve o foco",async({app,page})=>{
 test.setTimeout(120000);
 await app.abrir();
 await page.getByRole("link",{name:/minha conta/i}).click();
 await expect(page.locator(".ajustes-lista a").first()).toBeVisible();
 const destinos=await page.locator(".ajustes-lista a").evaluateAll(lista=>lista.map(link=>link.getAttribute("href")??""));
 expect(destinos).toContain("/ajustes/alertas");
 for(const destino of destinos){
  const id=destino.split("/").at(-1);
  expect((await page.goto(destino))?.ok(),destino).toBe(true);
  const secao = page.locator("#ajustes-"+id);
  await expect(secao).toBeVisible();
  await expect(page.locator(".ajustes-coluna > [id]")).toHaveCount(1);
  await page.locator(".ajustes-voltar").press("Enter");
  await expect(page.locator("#abrir-ajustes-"+id)).toBeFocused();
  console.log("MEDIDAS "+JSON.stringify({direto:destino,voltou:true}));
 }
});
