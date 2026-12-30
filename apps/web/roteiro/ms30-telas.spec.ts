// capturas: mc30-01ms30extra --project=next
import { resolve } from "node:path";
import { expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, usar, info) => {
    if(process.env.CAPTURAS !== "1" || info.project.name!=="next") return usar(baseURL);
    // O relógio da sessão acompanha o banco da prova, como na captura de Notas.
    const servidor = await subirComCofre("start",crypto.randomUUID());
    try {await usar(servidor.origem);} finally {await servidor.parar();}
  }
});
for (const tema of ["claro","grafite"] as const) {
  for (const baixa of [false,true]) {
    test("Painel, Timbro e Ajustes · "+tema+" · "+(baixa?"compacta":"padrão"), async ({page,app},info)=>{
      test.setTimeout(115_000);
      const mac=info.project.name.startsWith("mac-");
      const width=mac?(baixa?900:1280):(baixa?390:1440);
      const height=mac?(baixa?600:848):(baixa?844:900);
      const foto=process.env.CAPTURAS==="1";
      const path=(nome:string)=>resolve(process.cwd(),"../../test-results/fidelidade/MS-30",mac?"Mac":"Site",nome+"-"+tema+"-"+width+".png");
      const mostrar=async(nome:string,fullPage=false)=>{if(foto)await page.screenshot({path:path(nome),animations:"disabled",fullPage})};
      const preparar=async()=>page.evaluate(async (escolha)=>{
        document.documentElement.dataset.mcTheme=escolha;
        await document.fonts.ready;
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        window.scrollTo(0,0);
      },tema);
      await page.emulateMedia({colorScheme:tema==="grafite"?"dark":"light"});
      await page.setViewportSize({width,height});
      await app.abrir();
      await expect(page.locator(".tarefas-de-hoje").getByText("Nenhuma tarefa para hoje.")).toBeVisible();
      await preparar();
      const timbro=page.getByRole("button",{name:"Perguntar ao Timbro",exact:true});
      await expect(timbro).toBeVisible();
      await timbro.locator("img").evaluate((img:HTMLImageElement)=>img.decode());

      const box=await timbro.boundingBox();
      if(!box) throw new Error("Timbro fora da tela");

      await expect.soft(page.locator(".bloco-atualizacao")).toHaveCount(0);
      expect.soft(box).toMatchObject({width:56,height:56});
      await expect.soft(timbro).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
      await expect.soft(timbro).toHaveCSS("border-width","0px");
      await expect.soft(timbro).toHaveCSS("box-shadow","none");
      const conta=page.getByRole("link",{name:/Minha conta/});
      if(!await conta.isVisible()) await page.getByRole("button",{name:"Abrir menu",exact:true}).click();
      await conta.click();
      await expect(page.getByRole("heading",{name:"Meu perfil",exact:true})).toBeVisible();
      const aparencia=page.locator(".conta-aparencia");
      await expect(aparencia).toBeVisible();
      await expect(page.getByRole("heading",{name:"Links do Painel",exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:"Editar perfil e foto"})).toBeVisible();
      await preparar();
      if(baixa) {
        const links=page.locator(".conta-atalhos");
        await links.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
        await links.locator("li:nth-child(2) button").first().click({trial:true});
        await mostrar("links");
        await aparencia.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
        await aparencia.getByRole("combobox",{name:"Tema"}).click({trial:true});
        await mostrar("tema");
      }
      const medidas=await page.evaluate(()=>{
        const perfil=document.querySelector(".conta-identidade")!.getBoundingClientRect();
        const links=document.querySelector(".conta-atalhos")!.getBoundingClientRect();
        const aparencia=document.querySelector(".conta-aparencia")!.getBoundingClientRect();
        const captura=document.querySelector(".captura-flutuante")?.getBoundingClientRect();
        const problemas=Array.from(document.querySelectorAll(".ajustes .bloco")).filter(b=>b.scrollWidth>b.clientWidth+1).map(b=>b.className);
        return {excesso:document.documentElement.scrollWidth-innerWidth,problemas,vertical:links.top-perfil.bottom,horizontal:aparencia.left-perfil.right,folga:captura?captura.left-aparencia.right:null};
      });
      expect.soft(medidas.excesso).toBeLessThanOrEqual(0);
      expect.soft(medidas.problemas).toEqual([]);
      expect.soft(medidas.vertical).toBeCloseTo(24,0);
      if(!baixa) {
        expect.soft(medidas.horizontal).toBeCloseTo(24,0);
        if(medidas.folga!==null)expect.soft(medidas.folga).toBeGreaterThanOrEqual(8);
      }
      if(mac && !baixa) {
        await page.goto("/?semInternet=sim&hora=2026-03-16T14:00:00.000Z");
        await expect(page.locator(".tarefas-de-hoje").getByText("Tarefa guardada neste Mac")).toBeVisible();
        await preparar();
        await page.locator(".bloco-atualizacao").first().evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
        await mostrar("horario");
        await expect(page.locator(".bloco-atualizacao").first()).toHaveText("Dados de 11:00");
      }
    });
  }
}
