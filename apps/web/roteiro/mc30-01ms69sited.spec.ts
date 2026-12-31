// capturas: mc30-01ms69sited --project=memoria
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

const painel = (page: Page) => page.locator(".habitos-do-painel");
const quarta = "2026-03-18";
const segunda = "2026-03-16";
const terca = "2026-03-17";

function exemplo(nome: string, icone: string, vezes: number, marcas: string[] = []) {
  return {
    id: randomUUID(),
    version: 1,
    nome,
    icone,
    inicio: segunda,
    metas: [{ desde: segunda, vezes }],
    paradas: [],
    marcas,
  };
}

async function carregar(page: Page, lista: unknown[]) {
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await page.goto("/");
  await expect(painel(page)).toContainText("Nenhum hábito ainda.");
  await page.evaluate((dados) => window.memoria.comHabitos(dados), lista as HabitoEmMemoria[]);
  await page.reload();
  await expect(painel(page).getByRole("listitem")).toHaveCount(lista.length);
}

test("o ícone é sugerido só ao criar e a escolha vence até uma troca de nome", async ({
  page,
  app,
}) => {
  await app.abrir();
  await painel(page).getByRole("button", { name: "Novo hábito" }).click();
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  const nome = janela.getByLabel("Nome do hábito");
  for (const [texto, icone] of [
    ["Leitura", "Livro"],
    ["Estudo", "Formatura"],
    ["Academia", "Chama"],
    ["Meditação", "Broto"],
    ["Caminhar", "Passos"],
    ["Outro", "Alvo"],
  ] as const) {
    await nome.fill(texto);
    await expect(janela.getByRole("radio", { name: icone })).toBeChecked();
  }
  await janela.getByRole("radio", { name: "Chama" }).check();
  await nome.fill("Leitura");
  await expect(janela.getByRole("radio", { name: "Chama" })).toBeChecked();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await painel(page).getByRole("link", { name: "Ver hábitos" }).click();
  await page.getByRole("button", { name: "Leitura: editar" }).click();
  const editar = page.getByRole("dialog", { name: "Editar hábito" });
  await editar.getByLabel("Nome do hábito").fill("Estudo");
  await expect(editar.getByRole("radio", { name: "Chama" })).toBeChecked();
});

test("o cartão inteiro alterna por teclado e cliques sucessivos sem mudar de lugar", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await app.abrir();
  await painel(page).getByRole("button", { name: "Novo hábito" }).click();
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  await janela.getByLabel("Nome do hábito").fill("Leitura");
  await janela.getByLabel("Quantas vezes").selectOption("1");
  await janela.getByRole("button", { name: "Salvar" }).click();
  const alvo = painel(page).getByRole("button", { name: /^Leitura,/ });
  await expect(alvo).toHaveAccessibleDescription(/0 de 1 na semana.*Marcar hoje/);
  await alvo.focus();
  await page.evaluate(() => document.fonts.ready);
  const aqui = await alvo.boundingBox();
  const arte = alvo.locator("img").first();
  const inicial = await arte.getAttribute("src");
  for (const [tecla, valor] of [
    ["Space", "true"],
    ["Enter", "false"],
  ] as const) {
    await app.enviando(() => page.keyboard.press(tecla));
    await expect(alvo).toHaveAttribute("aria-pressed", valor);
    await expect(alvo).toBeFocused();
    await expect(arte).not.toHaveAttribute("src", /animate/);
    if (valor === "true") expect(await arte.getAttribute("src")).not.toBe(inicial);
    expect(await alvo.boundingBox()).toEqual(aqui);
  }
  await alvo.evaluate((el) => {
    // Reusar uma imagem já animada pula o segundo gesto no Chromium.
    const animacoes = new Set<string>();
    el.setAttribute("data-tempos", "");
    new MutationObserver(() => {
      const uri = decodeURIComponent(el.querySelector("img")?.src ?? "");
      const tempo = /dur="(\d+ms)"/.exec(uri);
      if (tempo) {
        animacoes.add(uri);
        el.setAttribute("data-distintas", String(animacoes.size));
        el.setAttribute("data-tempos", el.getAttribute("data-tempos") + String(tempo[1]));
      }
    }).observe(el, { subtree: true, attributes: true, attributeFilter: ["src"] });
  });
  for (const modo of ["normal", "sistema", "conta"]) {
    await page.emulateMedia({ reducedMotion: modo === "sistema" ? "reduce" : "no-preference" });
    if (modo === "conta")
      await page.evaluate(() =>
        document.documentElement.setAttribute("data-mc-reduzir-movimento", ""),
      );
    await alvo.evaluate((el) => el.setAttribute("data-tempos", ""));
    for (const valor of ["true", "false", "true", "false"]) {
      await app.enviando(() => alvo.click());
      await expect(alvo).toHaveAttribute("aria-pressed", valor);
      await expect(alvo.locator(".habito-placar")).toHaveText(
        valor === "true" ? "1 de 1" : "0 de 1",
      );
    }
    const tempos = await alvo.evaluate((el) =>
      ["--mc-duracao-dialogo", "--mc-duracao-retorno"].map((k) =>
        getComputedStyle(el).getPropertyValue(k),
      ),
    );
    await expect(alvo, JSON.stringify(tempos)).toHaveAttribute(
      "data-tempos",
      modo === "normal" ? "260ms180ms260ms180ms" : "",
    );
    await expect(alvo).toHaveAttribute("data-distintas", "4");
    await expect(arte).toHaveAttribute("src", inicial ?? "");
  }
});

test("com a rede indisponível o site avisa e permite repetir", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "O corte da rede exige o serviço de teste.");
  await app.abrir();
  await painel(page).getByRole("button", { name: "Novo hábito" }).click();
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  await janela.getByLabel("Nome do hábito").fill("Leitura");
  await janela.getByRole("button", { name: "Salvar" }).click();
  const alvo = painel(page).getByRole("button", { name: /^Leitura,/ });
  await expect(alvo).toBeVisible();
  await page.context().setOffline(true);
  await alvo.click();
  await expect(painel(page).getByRole("alert")).toBeVisible();
  await expect(alvo).toHaveAttribute("aria-pressed", "false");
  await page.context().setOffline(false);
  await app.enviando(() => alvo.click());
  await expect(alvo).toHaveAttribute("aria-pressed", "true");
  await expect(painel(page).getByRole("alert")).toHaveCount(0);
});

test.describe("cartões com a semana de prova", () => {
  test.skip(
    ({ casca }) => casca !== "memoria",
    "Os dados sintéticos também alimentam a ponte do Mac.",
  );
  test("Estudos não recebe uma marca manual por engano e mantém sua contribuição ao desfazer", async ({
    page,
  }) => {
    await carregar(page, [
      { ...exemplo("Estudo", "graduation", 3), estudo: [quarta] },
      { ...exemplo("Leitura", "book", 7, [quarta]), estudo: [quarta] },
    ]);
    const estudo = painel(page).getByRole("button", { name: /^Estudo, .*marcado pelo estudo/ });
    const duas = painel(page).getByRole("button", {
      name: /^Leitura, .*marcado à mão e pelo estudo/,
    });
    const total = painel(page).locator(".habitos-andamento");
    const versoes = () =>
      page.evaluate(() =>
        JSON.parse(sessionStorage.getItem("roteiro") ?? "{}").habitos.map(
          (h: { version: number }) => h.version,
        ),
      );
    await expect(total).toHaveText("2 de 10 na semana");
    await expect(estudo).toHaveAttribute("aria-pressed", "true");
    await expect(estudo.locator(".lucide-graduation-cap")).toBeVisible();
    await estudo.click();
    await expect(painel(page).getByText("Contado pelos Estudos")).toBeVisible();
    await expect(duas.locator(".habito-selo")).toBeVisible();
    await duas.click();
    const restante = painel(page).getByRole("button", { name: /^Leitura, .*marcado pelo estudo/ });
    await expect(restante).toHaveAttribute("aria-pressed", "true");
    await expect(restante.locator(".lucide-graduation-cap")).toBeVisible();
    await expect(restante.locator(".lucide-check")).toHaveCount(0);
    await expect.poll(versoes).toEqual([1, 2]);
    await restante.click();
    await expect(restante.locator("..").getByRole("status")).toHaveText("Contado pelos Estudos");
    await expect(total).toHaveText("2 de 10 na semana");
    await page.reload();
    await expect(estudo).toBeVisible();
    await expect(restante).toBeVisible();
    expect(await versoes()).toEqual([1, 2]);
  });
  test("folga vira extra sem avançar a cena, pausa e estreia ficam sem ação", async ({ page }) => {
    await carregar(page, [
      {
        ...exemplo("Correr", "steps", 2, [terca]),
        metas: [{ desde: segunda, vezes: 2, escolhidos: 2 + 8 }],
      },
      { ...exemplo("Pintar", "target", 3), paradas: [{ de: terca, ate: null, motivo: "pausa" }] },
      { ...exemplo("Meditar", "sprout", 7), inicio: "2026-03-19" },
    ]);
    const folga = painel(page).getByRole("button", { name: /^Correr,/ });
    await expect(folga).toHaveCSS("border-top-style", "dashed");
    await expect(folga).toContainText("Folga hoje");
    const cena = await folga.locator("img").first().getAttribute("src");
    await folga.click();
    await expect(folga).toContainText("Extra hoje");
    await expect(folga.locator(".habito-placar")).toHaveText("1 de 2");
    await expect(folga.locator("img").first()).toHaveAttribute("src", cena ?? "");
    await folga.click();
    await expect(folga).toContainText("Folga hoje");
    for (const texto of ["Pausado", "Começa em 19 de março"])
      await expect(painel(page).getByRole("button").filter({ hasText: texto })).toBeDisabled();
  });
  test("só quatro cenas, os demais cartões também marcam e o nome ampliado cabe", async ({
    page,
  }) => {
    const longo = "Caminhar antes do trabalho e observar as árvores da praça";
    await carregar(page, [
      exemplo(longo, "steps", 7),
      exemplo("Ler", "book", 1),
      exemplo("Estudo", "graduation", 4),
      exemplo("Nadar", "flame", 3),
      exemplo("Plantar", "sprout", 1),
      exemplo("Correr", "steps", 2),
      exemplo("Pintar", "target", 7),
    ]);
    const lista = painel(page).getByRole("listitem");
    await expect(lista.locator(".habito-paisagem")).toHaveCount(4);
    await expect(lista.last().locator(".habito-tracos span")).toHaveCount(7);
    const ultimo = lista.last().getByRole("button");
    await ultimo.click();
    await expect(ultimo).toHaveAttribute("aria-pressed", "true");
    await ultimo.click();
    await expect(ultimo).toHaveAttribute("aria-pressed", "false");
    await page.evaluate(() => {
      const textos = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".habitos-do-painel, .habitos-do-painel :is(h3,strong,.habito-placar,.habitos-andamento,.habito-no-painel-texto)",
        ),
      ).map((el) => [el, Number.parseFloat(getComputedStyle(el).fontSize)] as const);
      for (const [el, tamanho] of textos) {
        el.style.fontSize = `${tamanho * 2}px`;
        el.style.lineHeight = "1.3";
      }
    });
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await lista.evaluateAll((itens) =>
          itens
            .filter(
              (el) =>
                el.scrollWidth > el.clientWidth + 1 ||
                Array.from(el.querySelectorAll("button,strong,.habito-placar")).some(
                  (t) => t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1,
                ),
            )
            .map((el) => el.textContent),
        ),
      ).toEqual([]);
      await expect(lista.first().locator("strong")).toHaveText(longo);
      const coluna = await lista.evaluateAll(
        (itens) => new Set(itens.map((el) => el.getBoundingClientRect().left)).size,
      );
      expect(coluna).toBe(1);
      const linhas = await painel(page)
        .locator(".habitos-andamento")
        .evaluate((el) => el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight));
      expect(linhas).toBeLessThan(2.1);
    }
  });
});

import {resolve} from "node:path";
import {gzipSync} from "node:zlib";
import {readFileSync,readdirSync,existsSync} from "node:fs";
const pasta = resolve("../../test-results/fidelidade/MS-69");
const medidas: unknown[]=[];
const registra=(info:unknown)=>{medidas.push(info); if(test.info().project.name.startsWith("mac-"))console.log("MEDIDAS "+JSON.stringify(info));};
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"});});
const longa="Caminhar até a praia para observar o nascer do sol e as aves";
const itens=[
 exemplo("Leitura","book",5,[segunda,terca]),
 exemplo("Academia","flame",3,[segunda,terca,quarta]),
 {...exemplo("Estudo","graduation",4,[segunda]),estudo:[quarta]},
 exemplo("Caminhar","steps",7),
 exemplo("Meditar","sprout",1,[quarta]),
 exemplo("Escrever","target",3,[segunda]),
 exemplo("Alongar","steps",7,[segunda,terca]),
];
for (const qtd of [0,1,3,4,7]){
 test("Painel nas três larguras com "+qtd+" hábitos",async({page,app,casca})=>{
  test.setTimeout(100000);
  await page.emulateMedia({reducedMotion:"reduce"});
  const rede:string[]=[];
  page.on('request',req=>{if(req.resourceType()==='image'&&req.url().startsWith("http"))rede.push(new URL(req.url()).pathname)});
  await carregar(page,itens.slice(0,qtd));
  const bloco=painel(page);
  if(qtd===0) await expect(bloco.getByText("Nenhum hábito ainda.")).toBeVisible();
  const aviso=page.getByRole("button",{name:"Dispensar aviso"});
  if(await aviso.isVisible())await aviso.click();
  await page.mouse.move(0,0);
  for (const largura of [320,390,1440]){
   await page.setViewportSize({width:largura,height:largura===1440?900:largura===320?740:844});
   for (const tema of ["claro","grafite"] as const){
    await page.emulateMedia({colorScheme:tema==="grafite"?"dark":"light"});
    await page.evaluate(async tema=>{document.documentElement.setAttribute("data-mc-theme",tema);await document.fonts.ready},tema);
    const id=[qtd,tema,largura].join("-");
    await bloco.evaluate(async el=>{
      el.scrollIntoView({block:"center",behavior:"instant"});
      await Promise.all(Array.from(el.querySelectorAll("img"),i=>i.decode()));
    });
    const info=await bloco.evaluate(el=>{
     const r=(b:Element)=>{const {x,y,width,height}=b.getBoundingClientRect();return [x,y,width,height].map(Math.round)};
     const imgs=Array.from(el.querySelectorAll("img")).filter(img=>img.clientWidth>0);
     return {duasPaletas:Array.from(el.querySelectorAll("img")).map(i=>new TextEncoder().encode(decodeURIComponent(i.src.split(",")[1]!)).length), caixa:r(el),titulo:r(el.querySelector("header")!),cards:[...el.querySelectorAll("li button")].map(r),
       rede:Array.from(new Set(performance.getEntriesByType("resource").filter(e=>e.name.includes("habitos")||e.name.includes("cenas")).map(e=>e.name.split("?")[0]!.split("/").pop()))),
       tamanho:imgs.map(i=>[i.naturalWidth,i.naturalHeight]),bytes:imgs.map(i=>decodeURIComponent(i.src.split(",")[1]!).length),
       externas:imgs.filter(i=>!i.src.startsWith("data:image/svg+xml")).length,largura:document.documentElement.scrollWidth,
       cortes:[...el.querySelectorAll("li button,li strong,.habito-placar,header")].filter(e=>e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1).map(e=>e.tagName),
       total:el.querySelector(".habitos-andamento")?.textContent};
    });
    registra({id,...info,redeDeImagens:[...new Set(rede)]});
    await bloco.screenshot({path:resolve(pasta,id+".png"),animations:"disabled",scale:"css"});
    if(largura===1440&&qtd===3){
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:resolve(pasta,"painel-"+tema+".png"),animations:"disabled",scale:"css"});
    }
    expect.soft(info.cortes,id).toEqual([]);
    expect.soft(info.externas,id).toBe(0);
    expect.soft(info.tamanho,id).toEqual(Array(Math.min(qtd,4)).fill([240,96]));
    expect.soft(info.largura,id).toBe(largura);
    if(qtd%2===1)expect.soft(info.cards.at(-1)![2]!,id).toBeGreaterThanOrEqual(info.caixa[2]!-2);
    if(qtd>=3)expect.soft(info.cards[0]![1]!,id).toBe(info.cards[1]![1]);
   }
  }
 });
}
test("texto ampliado a 200% e origens", async({page})=>{
 await carregar(page,[{...exemplo(longa,"sprout",7,[quarta]),estudo:[quarta]}, {...exemplo("Nadar","target",2,[terca]),metas:[{desde:segunda,vezes:2,escolhidos:2+8}]},{...exemplo("Estudo","graduation",4),estudo:[quarta]},{...exemplo("Treino","flame",3),paradas:[{de:terca,ate:null,motivo:"pausa"}]},{...exemplo("Leitura","book",7),inicio:"2026-03-19"}]);
 const bloco=painel(page);
 await page.mouse.move(0,0);
 await page.emulateMedia({reducedMotion:"reduce"});
 await page.evaluate(()=>document.fonts.ready);
 for(const f of [1,2]){
  if(f===2)await page.evaluate(()=>{
   const regras=Array.from(document.querySelectorAll<HTMLElement>(".habitos-do-painel, .habitos-do-painel :is(h3,strong,.habito-placar,.habitos-andamento,.habito-no-painel-texto)")).map(e=>[e,Number.parseFloat(getComputedStyle(e).fontSize)] as const);
   for(const [e,n] of regras){e.style.fontSize=n*2+"px";e.style.lineHeight="1.25";}
  });
  for (const largura of [320,390,1440]){
   await page.setViewportSize({width:largura,height:f===2?2250:1200});
   for(const tema of ["claro","grafite"]){
     await page.evaluate(t=>document.documentElement.setAttribute("data-mc-theme",t),tema);
     await bloco.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
     const md=await bloco.evaluate(el=>{
       const total=el.querySelector(".habitos-andamento")!, botoes=Array.from(el.querySelectorAll("li button"));
       const cortes=[...el.querySelectorAll("li,li button,li strong,.habito-placar,header,.habitos-andamento,.habito-no-painel-texto")].filter(e=>e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1);
       return {linhas:total.clientHeight/parseFloat(getComputedStyle(total).lineHeight),altura:el.clientHeight, colunas:new Set(botoes.map(b=>b.getBoundingClientRect().left)).size, cortes:cortes.map(e=>e.className)};
     });
     registra({estado:[f,tema,largura],...md});
     expect.soft(md.cortes).toEqual([]);
     expect.soft(md.linhas).toBeLessThan(2.1);
     expect.soft(md.colunas).toBe(f===1?2:1);
     await bloco.screenshot({path:resolve(pasta,"estados-"+f+"x-"+tema+"-"+largura+".png"),animations:"disabled",scale:"css"});
   }
  }
 }
 const codigo=readFileSync(resolve("../../modules/habitos/lib/cenas.ts"));
 registra({gerador:codigo.length,gzip:gzipSync(codigo).length});
});
test("peso do gerador e registro visual do gesto",async({page})=>{
 await page.emulateMedia({colorScheme:"light",reducedMotion:"no-preference"});
 await carregar(page,[exemplo("Treino","flame",1)]);
 const arquivos=await page.evaluate(()=>performance.getEntriesByType("resource").filter(e=>e.name.includes(".js")).map(e=>new URL(e.name).pathname.split("/").at(-1)));
 for(const dist of ["dist/roteiro-memoria/assets","dist/roteiro-mac/assets","apps/web/.next/static/chunks"]){
   const pastaJS=resolve("../..",dist);
   if(!existsSync(pastaJS))continue;
   for(const arq of readdirSync(pastaJS).filter(a=>a.endsWith(".js"))){
    const texto = readFileSync(resolve(pastaJS,arq),"utf8");
    const meio=texto.indexOf("M48 32q4-1 6 3");
    if(meio<0)continue;
    const ini=texto.lastIndexOf("{book:0,flame:1",meio);
    const final=texto.indexOf("</svg>",meio);
    const trecho=texto.slice(ini,final+6);
    registra({dist,arq,carregado:arquivos.includes(arq),inicio:ini,fim:final,bruto:Buffer.byteLength(trecho),gzip:gzipSync(trecho).length});
   }
 }
 const botao=painel(page).getByRole("button",{name:/^Treino,/});
 await botao.scrollIntoViewIfNeeded();
 await page.evaluate(()=>document.fonts.ready);
 const clip=await botao.boundingBox();
 if(!clip) throw new Error("Cartão ausente");
 const foto=async(id:string)=>page.screenshot({clip,path:resolve(pasta,"gesto-"+id+".png"),scale:"css",animations:"allow"});
 await foto("inicial");
 for(const n of [1,2]){
  await botao.click();
  const inicio=Date.now();
  for(let j=0;j<6;j++) {
    const t=Date.now()-inicio;
    await foto([n,j,t].join("-"));
    if(t>=320)break;
  }
  await expect(botao.locator("img").first()).not.toHaveAttribute("src",/animate/);
  await foto(n+"-fim");
  await botao.click();
  await expect(botao).toHaveAttribute("aria-pressed","false");
  await expect(botao.locator("img").first()).not.toHaveAttribute("src",/animate/);
 }
});
