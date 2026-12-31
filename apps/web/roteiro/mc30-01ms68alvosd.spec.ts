// capturas: mc30-01ms68alvosd --project=memoria
import {test,expect} from "./casca.ts"
import {resolve} from "node:path"
import type {Page} from "@playwright/test"
const pasta=resolve("../../test-results/fidelidade/MS-68")
const medidas:unknown[]=[]
function medir(data:unknown){medidas.push(data);console.log("MEDIDAS "+JSON.stringify(data))}
test.afterAll(async ({},info)=>{await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(medidas),contentType:"text/plain"})})
import type {Locator} from "@playwright/test"
const TITULO = "Enviar a proposta para a Ana";

const bloco = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Tarefas de hoje" }) });
const linhas = (page: Page) => bloco(page).getByRole("listitem");
const caixa = (page: Page, titulo = TITULO) => bloco(page).getByRole("checkbox", { name: titulo });
const adicionar = (page: Page) => page.getByRole("button", { name: "Adicionar tarefa" }).first();
const campo = (janela: Locator) => janela.getByLabel("O que você precisa fazer?");
const prazo = (janela: Locator) => janela.getByLabel("Prazo");
const salvar = (janela: Locator) => janela.getByRole("button", { name: "Salvar tarefa" }).click();
const salva = (page: Page) => page.getByRole("dialog", { name: "Tarefa salva" });
const voltar = async (page: Page) => {
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(salva(page)).toBeHidden();
};

async function abrirJanela(page: Page) {
  await adicionar(page).click();
  return page.getByRole("dialog", { name: "Nova tarefa" });
}

async function criar(page: Page, titulo = TITULO, escolha = "hoje") {
  const janela = await abrirJanela(page);
  await campo(janela).fill(titulo);
  await prazo(janela).selectOption(escolha);
  await salvar(janela);
  await expect(salva(page)).toBeVisible();
  await voltar(page);
}

test("o alvo da caixa não cobre o título nem a linha vizinha", async ({ page, app }) => {
  await app.abrir()
  await page.evaluate(()=>{
   const events:unknown[]=[]
   const target=(e:EventTarget|null)=>e instanceof Element?[e.nodeName,e.className,e.closest("button")?.innerText]:null
   const rect=(e:Element|null)=>{if(!e)return null;const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}
   for(const name of ["pointerdown","click","pointerup"])document.addEventListener(name,e=>{
    const m=e as MouseEvent
    events.push([name,Math.round(performance.now()),location.pathname,document.documentElement.dataset.mcTroca,target(e.target),m.clientX,m.clientY,target(document.elementFromPoint(m.clientX,m.clientY)),rect(document.querySelector(".item-lista-titulo")),document.querySelector("[data-reserva]")?.className])
   },true)
   Object.assign(window,{events})
  })
  try{
  await criar(page, "Primeira");
  await page.clock.setFixedTime(new Date("2026-03-18T15:01:00Z"))
  await criar(page, "Segunda");
  const linha = linhas(page).first();
  const marcada = caixa(page, "Primeira");

  async function medirAlvos() {
    await linha.scrollIntoViewIfNeeded();
    const alvo = await linha.locator("label").boundingBox();
    const titulo = await linha.locator(".item-lista-titulo").boundingBox();
    if (!alvo || !titulo) throw new Error("linha sem alvo ou sem título");
    return { alvo, titulo, meio: alvo.y + alvo.height / 2 };
  }

  // Com ações registradas, o título leva à folha da tarefa. Cada clique começa no Painel.
  const abreDetalhes =
    (await linha.getByRole("button", { name: "Primeira", exact: true }).count()) === 1;
  for (const altura of ["titulo", "caixa"] as const) {
    const { titulo, meio } = await medirAlvos();
    medir({altura,titulo,meio})
    await page.mouse.click(
      titulo.x + 0.5,
      altura === "titulo" ? titulo.y + titulo.height / 2 : meio,
    );
    if (abreDetalhes) {
      const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
      await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue("Primeira");
      await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
      await expect(detalhe).toHaveCount(0);
      await page.getByRole("link", { name: "Painel", exact: true }).click();
    }
    await expect(marcada).not.toBeChecked();
  }

  const { alvo, meio } = await medirAlvos();

  // Dentro, junto de cada borda do alvo, o clique marca e desmarca.
  await page.mouse.click(alvo.x + alvo.width - 1, meio);
  await expect(marcada).toBeChecked();
  await page.mouse.click(alvo.x + 1, meio);
  await expect(marcada).not.toBeChecked();
  await page.mouse.click(alvo.x + alvo.width / 2, alvo.y + alvo.height - 1);
  await expect(marcada).toBeChecked();
  await expect(caixa(page, "Segunda")).not.toBeChecked();

  const vizinha = await linhas(page).nth(1).boundingBox();
  expect(alvo.y + alvo.height).toBeLessThanOrEqual(vizinha?.y ?? 0);
  } finally {
   medir(await page.evaluate(()=>(window as unknown as {events:unknown[]}).events))
   await page.screenshot({path:resolve(pasta,"alvos.png")})
  }
})