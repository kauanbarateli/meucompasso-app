// capturas: mc30-01ms57destinos --project=next --project=next-safari
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { criarConta, entrar } from "./casca.ts";
import { abrirServico, botao, dialogo, paisagens } from "./imagens-privadas.ts";
import { catalogoSimulado } from "./privacidade-imagens.ts";

let com: Awaited<ReturnType<typeof abrirServico>> | undefined;
let sem: typeof com;
const tamanho = { width: 900, height: 600 };
test.skip(process.env.CAPTURAS !== "1", "Somente na rodada de capturas.");
test.beforeEach(async ({ browserName: _ }, info) => {
  test.skip(!info.project.name.startsWith("next"), "Este roteiro usa o site compilado.");
  test.setTimeout(120_000);
});
test.afterAll(async () => {
  await com?.parar();
  await sem?.parar();
});
test.use({
  baseURL: async ({ browserName: _ }, usar) => {
    com ??= await abrirServico(true);
    await usar(com.origem);
  },
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
  actionTimeout: 12_000,
});
test.afterEach(async ({page},info)=>{
  if(info.status!=="failed"&&info.status!=="timedOut")return;
  if(!page.isClosed())await page.screenshot({path:fileURLToPath(new URL(`../../../test-results/fidelidade/MS-57/falha-${info.testId}.png`,import.meta.url))}).catch(()=>{});
});

test("depois de recarregar, lê o mesmo arquivo da estante na ficha e no Painel",async({page,browserName})=>{
  await entrar(page,await criarConta());
  const paisagem=await paisagens(page);
  await botao(page,"Abrir menu").click();
  await page.locator("#menu-destinos").getByRole("link",{name:"Biblioteca",exact:true}).click();
  await botao(page,"Adicionar livro").first().click();
  const janela=dialogo(page,"Adicionar livro");
  await janela.getByLabel("Título").fill("Mar aberto");
  const arquivo=janela.locator('input[type="file"]');
  await arquivo.setInputFiles({name:"exemplo.txt",mimeType:"text/plain",buffer:Buffer.from("amostra")});
  await expect(janela.getByRole("alert")).toContainText("JPEG ou PNG");
  await arquivo.setInputFiles({name:"capa.png",mimeType:"image/png",buffer:Buffer.from(paisagem.azul.split(",")[1]??"","base64")});
  const recorte=dialogo(page,"Recortar foto da capa");
  await recorte.getByRole("slider",{name:"Ampliação"}).press("ArrowRight");
  await recorte.getByRole("slider",{name:"Posição horizontal"}).press("ArrowRight");
  await recorte.getByRole("slider",{name:"Posição vertical"}).press("ArrowRight");
  await botao(recorte,"Aplicar recorte").click();
  await expect(recorte).toBeHidden();
  await expect(janela.locator(".biblioteca-previa-capa img[data-pronta=true]")).toBeVisible();
  await botao(janela,"Adicionar ao painel").click();
  await expect(janela).toBeHidden();
  const estante=botao(page,"Mar aberto").locator(".biblioteca-impressao img[data-pronta=true]");
  await expect(estante).toBeVisible();
  const imagem=await estante.getAttribute("src");
  expect(imagem?.startsWith("data:image")).toBe(true);
  const destino=async (nome:string,alvo:Locator)=>{
    await expect(alvo).toBeVisible();
    expect(await alvo.getAttribute("src")===imagem).toBe(true);
    for(const tema of ["claro","grafite"]){
      await page.evaluate(t=>document.documentElement.setAttribute("data-mc-theme",t),tema);
      await alvo.evaluate(e=>e.scrollIntoView({block:"center",behavior:"instant"}));
      await expect(alvo).toBeInViewport({ratio:0.95});
      await page.screenshot({path:fileURLToPath(new URL(`../../../test-results/fidelidade/MS-57/${browserName}-${nome}-${tema}-1440.png`,import.meta.url)),animations:"disabled"});
    }
  };
  await page.reload();
  await destino("05-estante",estante);
  await botao(page,"Mar aberto").click();
  await expect(page.getByRole("heading",{name:"Detalhes do livro"})).toBeVisible();
  await destino("06-ficha",page.locator(".biblioteca-livro .biblioteca-impressao img[data-pronta=true]").first());
  await page.getByRole("link",{name:"Painel",exact:true}).click();
  await destino("07-painel",page.locator(".biblioteca-painel .biblioteca-impressao img[data-pronta=true]"));
});
