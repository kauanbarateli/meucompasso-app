// capturas: mc30-01ms51antes --project=next
const corrigido = false;
import type { Page } from "@playwright/test";

import { criarConta, entrar, expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

// O serviço comum das capturas tem a data parada, e a sessão aberta nele já nasce vencida para o
// navegador. Estes sobem a mesma compilação com o relógio de verdade, com e sem armazenamento.
type Servico = Awaited<ReturnType<typeof subirComCofre>>;
let comArmazenamento: Servico | undefined;
let semArmazenamento: Servico | undefined;
test.beforeAll(async () => {
  process.env.ARQUIVOS_SIMULADOS = "1";
  comArmazenamento = await subirComCofre("start", crypto.randomUUID());
  process.env.ARQUIVOS_SIMULADOS = "";
  semArmazenamento = await subirComCofre("start", crypto.randomUUID());
  process.env.ARQUIVOS_SIMULADOS = "1";
});
test.afterAll(async () => {
  await comArmazenamento?.parar();
  await semArmazenamento?.parar();
});

async function sinalDoServico(page: Page) {
  let sinal: unknown;
  await page.waitForResponse(async (resposta) => {
    if (!resposta.url().endsWith("/api/v1/consultas/capaDoPainel")) return false;
    try {
      sinal = (await resposta.json()).data.photo_available;
      return true;
    } catch {
      return false;
    }
  });
  return sinal;
}

const aviso = "A foto fica visível só na sua conta.";
const nome = "Escolha o nome que aparece na saudação.";
const botao = (page:Page, name:string)=>page.getByRole("button",{name,exact:true});
for (const ligado of [true,false]) {
  const estado=ligado?"com":"sem";
  test("Configuração inicial "+estado+" armazenamento", async ({browser})=>{
    test.setTimeout(180_000);
    const servidor=ligado?comArmazenamento:semArmazenamento;
    if (!servidor) throw new Error("Faltou serviço.");
    const contexto = await browser.newContext({baseURL:servidor.origem,viewport:{width:1440,height:900},reducedMotion:"reduce",locale:"pt-BR"});
    try{
      const page=await contexto.newPage();
      await entrar(page,await criarConta("America/Sao_Paulo",{nome:"Clara Martins",comConfiguracao:true}));
      await page.goto("/primeiro-acesso");
      const sinal=sinalDoServico(page);
      await botao(page,"Vamos começar").click();
      expect(await sinal).toBe(ligado);
      await expect(page.getByLabel("Nome para a saudação")).toBeVisible();
      await expect(botao(page,"Continuar")).toBeVisible();
      const adicionar=botao(page,"Adicionar foto");
      const frase=page.getByText(aviso);
      if(ligado)await expect(adicionar).toBeVisible();
      else await expect(adicionar).toHaveCount(0);
      await expect(page.getByText(corrigido?nome:nome+" "+aviso,{exact:true})).toBeVisible();
      if(corrigido&& !ligado)await expect(frase).toHaveCount(0);
      else await expect(frase).toBeVisible();
      if(corrigido&&ligado)await expect(page.locator(".conta-foto-configuracao").getByText(aviso)).toBeVisible();
      for(const tema of ["claro","grafite"]){
        await page.emulateMedia({reducedMotion:"reduce",colorScheme:tema==="claro"?"light":"dark"});
        for(const width of [1440,390,320]){
          await page.setViewportSize({width,height:width===320?740:width===390?844:900});
          await page.evaluate(async (tema)=>{
            document.documentElement.setAttribute("data-mc-theme",tema);
            await document.fonts.ready;
            window.scrollTo(0,0);
          },tema);
          await page.screenshot({path:PASTA+"perfil-"+estado+"-"+tema+"-"+width+".png",caret:"hide",animations:"disabled",fullPage:true});
          expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        }
      }
      if(corrigido && ligado) {
        await adicionar.click();
        await expect(botao(page,"Cancelar")).toBeVisible();
        await expect(frase).toHaveCount(0);
        await botao(page,"Cancelar").click();
        await expect(adicionar).toBeVisible();
        await expect(frase).toBeVisible();
      }
    }finally{await contexto.close()}
  });
}
