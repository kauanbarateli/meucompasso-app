import { expect, type Locator, type Page, test } from "@playwright/test";
const cenas = {"farol":"Farol","dunas":"Dunas","aurora":"Aurora","trem":"Trem","garca":"Garça","baloes":"Balões","casario":"Casario","baleia":"Baleia"};
const botao = (alvo: Page | Locator, name: string) => alvo.getByRole("button", {name,exact:true});
async function capturar(page:Page,nome:string){
 if(process.env.CAPTURAS !== "1") return;
 await page.evaluate(()=> document.fonts.ready);
 await page.screenshot({path:`../../test-results/fidelidade/MS-67/mac-${nome}.png`,scale:"css",animations:"disabled"});
}

test("a janela da imagem antes do ajuste", async ({page})=>{
 await page.goto("/");
 await page.getByRole("link",{name:/Minha conta/}).click();
 await botao(page,"Escolher imagem do Painel").click();
 const janela = page.getByRole("dialog",{name:"Imagem do Painel"});
 const cancelar = botao(janela,"Cancelar");
 const escolher = botao(janela,"Escolher imagem JPEG ou PNG");
 await expect(escolher).toBeEnabled();
 for(const width of [1440,390,320]){
  await page.setViewportSize({width,height:width===320?568:900});
  await page.mouse.move(0,0);
  await capturar(page,`janela-${width}`);
  const medidas=await cancelar.evaluate(el=>{
    const base=el.closest("dialog")?.getBoundingClientRect().bottom ?? 0;
    return {folga:base-el.getBoundingClientRect().bottom, fundo:getComputedStyle(el).backgroundColor};
  });
  console.log("MEDIDAS "+JSON.stringify({width,...medidas}));

 }
 await cancelar.click();
 await expect(janela).toBeHidden();
});
