// capturas: mc30-01ms29c --project=next
import { resolve } from "node:path";
import { test,expect } from "./casca.ts";
for(const tema of ["claro","grafite"] as const){
  for(const width of [1440,390]){
    for (const rota of ["entrar","recuperar-senha","criar-conta"]) test("MS-29 · "+rota+" "+tema+" "+width,async({page})=>{
      test.setTimeout(50000);
      page.setDefaultTimeout(12000);
      await page.setViewportSize({width,height:width===390?844:900});
      await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark",reducedMotion:"reduce"});
      const foto=async(estado:string)=>{
        await page.evaluate(()=>window.scrollTo(0,0));
        await expect.poll(()=>page.evaluate(()=>document.fonts.status==="loaded" && [...document.images].filter(i=>i.getClientRects().length).every(i=>i.complete&&i.naturalWidth>0)),{timeout:15000,message:"fontes e imagens de "+estado}).toBe(true);
        await expect(page.getByText(/Este app mantém o acesso neste Mac|Você conecta o Google e o ClickUp/)).toHaveCount(0);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
        if(process.env.CAPTURAS==="1")
          await page.screenshot({animations:"disabled",fullPage:true,path:resolve(process.cwd(),"../../test-results/fidelidade/MS-29/Site",estado+"-"+tema+"-"+width+".png")});
      };
      if(rota==="entrar") {
      await page.goto("/entrar");
      const entrar=page.getByRole("button",{name:"Entrar",exact:true});
      await expect(entrar).toBeEnabled();
      const recuperar=page.getByRole("link",{name:"Esqueci minha senha"});
      await expect(recuperar).toHaveCSS("text-decoration-line","underline");
      const senha=await page.getByLabel("Senha",{exact:true}).boundingBox();
      const link=await recuperar.boundingBox();
      const acao=await entrar.boundingBox();
      if (!senha || !link || !acao) throw new Error("Faltam ações da entrada.");
      expect(link.y).toBeGreaterThanOrEqual(senha.y+senha.height);
      expect(link.y+link.height).toBeLessThanOrEqual(acao.y);
      await foto("entrar");
      await recuperar.click();
      await expect(page.getByRole("heading",{name:"Ainda não dá para recuperar"})).toBeVisible();
      return;
      }
      if(rota==="recuperar-senha"){
        await page.goto("/recuperar-senha");
        await expect(page.getByRole("heading",{name:"Ainda não dá para recuperar"})).toBeVisible();
        await foto("recuperar");
        return;
      }
      await page.goto("/criar-conta");
      await expect(page.getByLabel("Nome",{exact:true})).toBeVisible();
      await foto("criar");
      await page.getByLabel("Nome",{exact:true}).fill("Iara");
      await page.getByLabel("E-mail",{exact:true}).fill("iara@exemplo.invalid");
      await page.getByRole("checkbox",{name:/li e aceito/i}).check();
      await page.getByRole("button",{name:"Continuar",exact:true}).click();
      await expect(page.getByLabel("Confirme a senha",{exact:true})).toBeVisible();
      await foto("definir-senha");
    });
  }
}
