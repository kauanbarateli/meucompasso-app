/**
 * Refaz as imagens da página pública a partir da casca em memória do próprio produto, com os
 * dados de demonstracao.ts: `pnpm --filter @app/web conheca:imagens`, pela fila da máquina.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diaCivil, fuso } from "@app/base/tempo";
import { type Browser, chromium, type Page } from "@playwright/test";
import { build, type InlineConfig, preview } from "vite";
import { linhasDeDemonstracao, resumo, tituloAnotado, tituloReaberto } from "./demonstracao.ts";

const DESTINO = import.meta.dirname;
const CASCA = join(DESTINO, "../../../..");
/** Um dia fixo, para duas execuções darem as mesmas imagens. */
const AGORA = "2026-03-10T12:00:00Z";
const HOJE = diaCivil("2026-03-10");
const FUSO = fuso("America/Sao_Paulo");

const TEMAS = [
  { nome: "claro", esquema: "light" },
  { nome: "grafite", esquema: "dark" },
] as const;

/** A segunda e última ampliação: a janela de 484 enche a coluna de produto, de 652. */
const AMPLIADA = 652 / 484;

/**
 * A largura é a que a página mostra, em pontos da interface; a ampliação, o tamanho em que
 * ela aparece. O arquivo sai com o dobro disso, e a página declara a metade.
 */
const FORMATOS = [
  {
    nome: "largo",
    tela: 1440,
    bloco: { largura: 652, ampliacao: 1 },
    atraso: { largura: 484, ampliacao: AMPLIADA },
    janela: { ampliacao: AMPLIADA },
    linha: { largura: 408, ampliacao: AMPLIADA },
  },
  {
    nome: "estreito",
    tela: 390,
    bloco: { largura: 324, ampliacao: 1 },
    atraso: { largura: 358, ampliacao: 1 },
    janela: { ampliacao: 1 },
    linha: { largura: 324, ampliacao: 1 },
  },
] as const;
type Tema = (typeof TEMAS)[number];

async function abrir(
  navegador: Browser,
  endereco: string,
  tema: Tema,
  tela: number,
  ampliacao: number,
  largura?: number,
) {
  const contexto = await navegador.newContext({
    viewport: { width: tela, height: 900 },
    deviceScaleFactor: 2 * ampliacao,
    colorScheme: tema.esquema,
    reducedMotion: "reduce",
    locale: "pt-BR",
    timezoneId: FUSO,
  });
  const pagina = await contexto.newPage();
  await pagina.clock.setFixedTime(AGORA);
  await pagina.addInitScript(
    (estado) => sessionStorage.setItem("roteiro", estado),
    JSON.stringify({ fuso: FUSO, tarefas: linhasDeDemonstracao(HOJE), recibos: {} }),
  );
  await pagina.goto(endereco);
  if (largura) {
    await pagina.addStyleTag({
      content: `.painel{padding:0}.painel-blocos{grid-template-columns:minmax(0,${largura}px)}`,
    });
  }
  await pagina.getByRole("heading", { name: "Tarefas de hoje" }).waitFor();
  await pagina.evaluate(() => document.fonts.ready);
  return { pagina, contexto };
}

/**
 * Linhas inteiras do bloco, sem o cabeçalho, do começo da caixa de marcar ao fim do detalhe:
 * assim as bordas da imagem caem nas margens da página. `largura` é a desse recorte.
 */
async function recortarLinhas(pagina: Page, primeira: number, quantas: number, largura: number) {
  // Só o risco entre as linhas do recorte fica; os das vizinhas sairiam pela metade.
  await pagina.addStyleTag({
    content:
      `.tarefas-de-hoje li:nth-child(${primeira + 1})::before,` +
      `.tarefas-de-hoje li:nth-child(${primeira + quantas + 1})::before{display:none !important}` +
      ".tarefas-de-hoje .bloco-cabecalho{border-bottom-color:transparent}",
  });
  const linhas = pagina.locator(".tarefas-de-hoje li");
  const medir = async () => {
    const caixa = await linhas.nth(primeira).locator(".selecao-caixa").boundingBox();
    const detalhe = await linhas.nth(primeira).locator(".item-lista-detalhe").boundingBox();
    const inicio = await linhas.nth(primeira).boundingBox();
    const fim = await linhas.nth(primeira + quantas - 1).boundingBox();
    if (!caixa || !detalhe || !inicio || !fim) throw new Error("A linha não apareceu.");
    return {
      x: caixa.x,
      y: inicio.y + 1,
      width: detalhe.x + detalhe.width - caixa.x,
      height: fim.y + fim.height - inicio.y - 1,
    };
  };
  // O bloco é alargado até o recorte ter a largura pedida: o que sobra é margem da interface.
  const bloco = await pagina.locator(".tarefas-de-hoje").boundingBox();
  if (!bloco) throw new Error("O bloco de tarefas não apareceu.");
  const margens = bloco.width - (await medir()).width;
  await pagina.addStyleTag({
    content: `.painel-blocos{grid-template-columns:minmax(0,${largura + margens}px)}`,
  });
  return pagina.screenshot({ clip: await medir() });
}

async function capturar(navegador: Browser, endereco: string) {
  const png = new Map<string, Buffer>();
  for (const formato of FORMATOS) {
    for (const tema of TEMAS) {
      const sufixo = `${formato.nome}-${tema.nome}`;
      const abrirEm = (ampliacao: number, largura?: number) =>
        abrir(navegador, endereco, tema, formato.tela, ampliacao, largura);

      {
        const { ampliacao, largura } = formato.bloco;
        const { pagina, contexto } = await abrirEm(ampliacao, largura);
        if (formato.nome === "largo") {
          await pagina.addStyleTag({
            content: ".tarefas-de-hoje{box-shadow:none}html,body{background:transparent}",
          });
          png.set(
            `bloco-${sufixo}`,
            await pagina.locator(".tarefas-de-hoje").screenshot({ omitBackground: true }),
          );
        } else {
          // No celular o cabeçalho não cabe: entram só as linhas, como o produto as desenha.
          png.set(`bloco-${sufixo}`, await recortarLinhas(pagina, 0, resumo.total, largura));
        }
        await contexto.close();
      }
      {
        const { ampliacao, largura } = formato.atraso;
        const { pagina, contexto } = await abrirEm(ampliacao, largura);
        png.set(`atraso-${sufixo}`, await recortarLinhas(pagina, 0, 2, largura));
        await contexto.close();
      }
      {
        const { pagina, contexto } = await abrirEm(formato.janela.ampliacao);
        await pagina.getByRole("button", { name: "Adicionar tarefa" }).click();
        await pagina.getByLabel("O que você precisa fazer?").fill(tituloAnotado);
        await pagina.addStyleTag({
          content:
            "html,body{background:transparent}.painel{visibility:hidden}" +
            ".dialogo{visibility:visible;box-shadow:none}" +
            ".dialogo::backdrop{background:transparent;backdrop-filter:none}",
        });
        png.set(
          `janela-${sufixo}`,
          await pagina.locator("dialog").screenshot({ omitBackground: true }),
        );
        await contexto.close();
      }
      {
        const { ampliacao, largura } = formato.linha;
        const { pagina, contexto } = await abrirEm(ampliacao, largura);
        const linhas = pagina.locator(".tarefas-de-hoje li");
        const feita = linhas.filter({ hasText: tituloReaberto });
        const textos = await linhas.allTextContents();
        const indice = textos.findIndex((texto) => texto.includes(tituloReaberto));
        png.set(`feita-${sufixo}`, await recortarLinhas(pagina, indice, 1, largura));
        await feita.getByRole("checkbox").click();
        await feita.getByText("Hoje", { exact: true }).waitFor();
        await pagina.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await pagina.mouse.move(0, 0);
        png.set(`reaberta-${sufixo}`, await recortarLinhas(pagina, indice, 1, largura));
        await contexto.close();
      }
    }
  }
  return png;
}

/**
 * WebP pelo próprio navegador: nenhuma dependência nova para converter. Com perda pesa menos
 * que sem, e em dobro de pontos o texto continua nítido com 0,8.
 */
async function gravar(navegador: Browser, imagens: Map<string, Buffer>) {
  const pagina = await navegador.newPage();
  let total = 0;
  for (const [nome, png] of imagens) {
    const dados = await pagina.evaluate(async (base64) => {
      const imagem = new Image();
      imagem.src = `data:image/png;base64,${base64}`;
      await imagem.decode();
      const tela = document.createElement("canvas");
      tela.width = imagem.naturalWidth;
      tela.height = imagem.naturalHeight;
      tela.getContext("2d")?.drawImage(imagem, 0, 0);
      return tela.toDataURL("image/webp", 0.8).split(",")[1] ?? "";
    }, png.toString("base64"));
    const webp = Buffer.from(dados, "base64");
    writeFileSync(join(DESTINO, `${nome}.webp`), webp);
    total += webp.length;
  }
  console.log(`${imagens.size} imagens, ${total} bytes`);
}

const temporaria = mkdtempSync(join(tmpdir(), "conheca-"));
const configuracao: InlineConfig = {
  configFile: false,
  envDir: false,
  logLevel: "warn",
  root: join(CASCA, "apps/web/roteiro/memoria"),
  cacheDir: join(temporaria, "cache"),
  build: { outDir: join(temporaria, "casca"), emptyOutDir: true },
  preview: { host: "127.0.0.1", port: 5118, strictPort: false },
};
try {
  await build(configuracao);
  const servidor = await preview(configuracao);
  const navegador = await chromium.launch();
  try {
    const endereco = servidor.resolvedUrls?.local[0];
    if (!endereco) throw new Error("A casca em memória não abriu.");
    await gravar(navegador, await capturar(navegador, endereco));
  } finally {
    await navegador.close();
    await servidor.close();
  }
} finally {
  rmSync(temporaria, { recursive: true, force: true });
}
