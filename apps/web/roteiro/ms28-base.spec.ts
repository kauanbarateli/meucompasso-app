// capturas: mc30-01ms28b --project=next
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
async function fotos(page:Page, info:TestInfo, nome:string){
  if(process.env.CAPTURAS!=="1") return;
  const origem = info.project.name.startsWith("mac-")?"mac":"site";
  await page.evaluate(()=>document.fonts.ready);
  for (const tema of ["claro","grafite"]) {
    await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark"});
    await page.evaluate(t=>document.documentElement.dataset.mcTheme=t,tema);
    await page.screenshot({animations:"disabled",path:resolve(process.cwd(),"../../test-results/fidelidade/MS-28",origem+"-"+nome+"-"+tema+".png")});
  }
}
for(const [nome, rota, acao, titulo] of [
["curso","Estudos","Novo curso","Novo curso"],
["projeto","Projetos","Novo projeto","Novo projeto"],
["habito","","Novo hábito","Novo hábito"],
["evento","Agenda","Novo evento","Novo evento"],
["tarefa","","Adicionar tarefa","Nova tarefa"]
] as const){
 test("MS-28 · "+titulo, async({page,app},info)=>{
   await app.abrir();
   if(rota==="Estudos") await abrirDestino(page,ENDERECOS.estudos);
   else if(rota) await page.getByRole("link",{name:rota,exact:true}).click();
   await page.getByRole("button",{name:acao,exact:true}).first().click();
   const dialog=page.getByRole("dialog",{name:titulo});
   await expect(dialog).toBeVisible();
   const input=dialog.locator('input:visible:not([type="checkbox"], [type="radio"], [type="hidden"]),textarea:visible').first();
   await input.click();
   await expect(input).toBeFocused();
   await expect(input).toHaveCSS("outline-style","none");
   await fotos(page,info,nome);
   expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
   if(nome==="curso"){
     const buttons=dialog.locator(".dialogo-rodape button");
     await expect(buttons).toHaveCount(2);
     const [a,b]=await buttons.evaluateAll(ns=>ns.map(n=>n.getBoundingClientRect().toJSON()));
     expect(a.height).toBeGreaterThanOrEqual(40);
     expect(b.height).toBeLessThanOrEqual(44);
     expect(Math.abs(a.y-b.y)).toBeLessThan(2);
     await page.keyboard.press("Tab");
     await page.keyboard.press("Shift+Tab");
     await expect(input).toBeFocused();
     await expect(input).toHaveCSS("outline-style","solid");
     await fotos(page,info,"curso-tab");
     await input.click();
     await page.keyboard.type("Curso de ilustração");
     await expect(input).toHaveCSS("outline-style","none");
     await page.setViewportSize({width:390,height:730});
     await fotos(page,info,"curso-390");
     expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
     await dialog.getByRole("button",{name:"Agora não"}).click();
     await expect(dialog.getByRole("button",{name:"Continuar editando"})).toBeVisible();
   }
   if(nome==="tarefa"){
     const seletor=dialog.getByRole("combobox",{name:"Prazo"});
     
     await seletor.click();
     await expect(seletor).toHaveCSS("outline-style","none");
   }
 });
}
test("MS-28 · editar sem caixa em Notas",async({page,app},info)=>{
  await app.abrir();
  if(info.project.name.startsWith("mac-")) { 
  await page.evaluate(() => {
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage(mensagem: { type: string; name?: string }): Promise<unknown> };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    ponte.postMessage = (mensagem) => {
      if (mensagem.type === "consultar" && mensagem.name === "cadernos")
        return Promise.resolve({
          contract: "ponte-mac/v1",
          ok: true,
          data: { items: [], quick_total: 0, total: 0 },
        });
      if (mensagem.type === "consultar" && mensagem.name === "notas")
        return Promise.resolve({
          contract: "ponte-mac/v1",
          ok: true,
          data: { items: [], mais: false },
        });
      return enviar(mensagem);
    };
  });
   }
  await abrirDestino(page,ENDERECOS.notas);
  await expect(page.getByText("Nenhuma nota aqui.")).toBeVisible();
  await page.getByRole("button",{name:"Nova nota",exact:true}).click();
  const titulo=page.getByRole("textbox",{name:"Título",exact:true});
  await expect(titulo).toBeVisible();
  await titulo.click();
  await expect(titulo).toHaveCSS("outline-style","none");
  await page.keyboard.type("Roteiro de leitura");
  const texto=page.getByRole("textbox",{name:"Texto da nota"});
  await texto.click();
  await page.keyboard.type("Capítulo de abertura");
  await expect(texto).toBeFocused();
  await expect(texto).toHaveCSS("outline-style","none");
  await fotos(page,info,"notas");
});
