// capturas: mc30-01ms30base --project=next
import { resolve } from "node:path";
import { type Page, type TestInfo } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, usar, info) => {
    if(process.env.CAPTURAS !== "1" || info.project.name!=="next") return usar(baseURL);
    // O relógio da sessão acompanha o banco da prova, como na captura de Notas.
    const servidor = await subirComCofre("start",crypto.randomUUID());
    try {await usar(servidor.origem);} finally {await servidor.parar();}
  }
});
test('Ajustes antes da revisão', async ({app,page},info) => {
  const mac=info.project.name.startsWith('mac-');
  await page.setViewportSize({width:mac?1280:1440,height:900});
  await app.abrir();
  await page.getByRole('link',{name:/minha conta/i}).click();
  await expect(page.getByRole("heading",{name:"Ajustes",exact:true})).toBeVisible();
  await expect(page.locator('.conta-aparencia')).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({animations:'disabled',fullPage:true,path:resolve(process.cwd(),"../../test-results/fidelidade/MS-30",(mac?"mac":"site")+"-antes.png")});
});
