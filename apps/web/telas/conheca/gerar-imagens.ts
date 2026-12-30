/**
 * No GitHub, antes da compilação: pnpm --filter @app/web conheca:imagens.
 * Só a casca em memória. Sem serviço do app, sessão real ou dados de produção.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerProduto } from "@app/base/produto";
import { diaCivil, fuso } from "@app/base/tempo";
import { type Browser, chromium, type Page } from "@playwright/test";
import { build, type InlineConfig, preview } from "vite";
import { ENDERECOS } from "../enderecos.ts";
import {
  agora,
  linhasDeDemonstracao,
  rotinaDeDemonstracao,
  tituloAtrasado,
} from "./demonstracao.ts";

const DESTINO = import.meta.dirname;
const CASCA = join(DESTINO, "../../../..");
const FUSO = fuso("America/Sao_Paulo");
const exemplo = JSON.stringify({
  fuso: FUSO,
  tarefas: linhasDeDemonstracao(diaCivil(agora.slice(0, 10))),
  habitos: rotinaDeDemonstracao(),
  recibos: {},
});

const TEMAS = [
  { nome: "claro", esquema: "light" },
  { nome: "grafite", esquema: "dark" },
] as const;

// A altura dos detalhes é a da peça inteira, inclusive se uma linha quebrar no celular.
const FORMATOS = [
  { nome: "largo", painel: { width: 1440, height: 900 }, tela: 960, capa: 1600, detalhe: 1448 },
  { nome: "estreito", painel: { width: 390, height: 600 }, tela: 390, capa: 716, detalhe: 716 },
] as const;

async function estabilizar(pagina: Page) {
  const aviso = pagina.getByRole("button", { name: "Dispensar aviso" }).first();
  if (await aviso.isVisible()) await aviso.click();
  await pagina.mouse.move(0, 0);
  await pagina.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images)
        .filter((img) => img.getClientRects().length > 0)
        .map((img) => img.decode()),
    );
  });
}

async function webp(pagina: Page, fonte: Buffer, largura: number, nome: string) {
  const { base64, altura } = await pagina.evaluate(
    async ({ png, largura, qualidade }) => {
      const imagem = new Image();
      imagem.src = `data:image/png;base64,${png}`;
      await imagem.decode();
      const tela = document.createElement("canvas");
      tela.width = largura;
      tela.height = 2 * Math.round((imagem.naturalHeight * largura) / imagem.naturalWidth / 2);
      const contexto = tela.getContext("2d");
      if (!contexto) throw new Error("Sem tela de desenho.");
      contexto.imageSmoothingQuality = "high";
      contexto.drawImage(imagem, 0, 0, tela.width, tela.height);
      // O Painel é o único WebP que disputa a rede com a fonte e o código na abertura.
      const url = tela.toDataURL("image/webp", qualidade);
      if (!url.startsWith("data:image/webp;base64,")) throw new Error("Sem suporte a WebP.");
      return { base64: url.slice(url.indexOf(",") + 1), altura: tela.height };
    },
    { png: fonte.toString("base64"), largura, qualidade: nome.startsWith("painel-") ? 0.5 : 0.8 },
  );
  const arquivo = Buffer.from(base64, "base64");
  console.log(`${nome}: ${largura} × ${altura} · ${arquivo.length} bytes`);
  return arquivo;
}

/** Assinatura original e o mesmo Painel da abertura. Só a imagem de compartilhamento é PNG. */
async function compartilhamento(pagina: Page, painel: Buffer) {
  const assinatura = lerProduto().marca.assinatura;
  if (!assinatura) throw new Error("Falta a assinatura do produto.");
  const base64 = await pagina.evaluate(
    async ({ assinatura, painel }) => {
      const logo = new Image();
      logo.src = assinatura;
      const imagem = new Image();
      imagem.src = `data:image/png;base64,${painel}`;
      await Promise.all([logo.decode(), imagem.decode()]);
      const tela = document.createElement("canvas");
      tela.width = 1200;
      tela.height = 630;
      const contexto = tela.getContext("2d");
      if (!contexto) throw new Error("Sem tela de desenho.");
      contexto.fillStyle = getComputedStyle(document.body).backgroundColor;
      contexto.fillRect(0, 0, tela.width, tela.height);
      contexto.imageSmoothingQuality = "high";
      contexto.drawImage(logo, 460, 24, 280, (280 * logo.naturalHeight) / logo.naturalWidth);
      contexto.drawImage(imagem, 200, 108, 800, 500);
      return tela.toDataURL("image/png").split(",")[1] ?? "";
    },
    { assinatura, painel: painel.toString("base64") },
  );
  if (!base64) throw new Error("Imagem de compartilhamento vazia.");
  return Buffer.from(base64, "base64");
}

async function capturar(navegador: Browser, endereco: string) {
  const arquivos = new Map<string, Buffer>();
  for (const formato of FORMATOS) {
    for (const tema of TEMAS) {
      const contexto = await navegador.newContext({
        viewport: formato.painel,
        deviceScaleFactor: 2,
        colorScheme: tema.esquema,
        reducedMotion: "reduce",
        locale: "pt-BR",
        timezoneId: FUSO,
        serviceWorkers: "block",
      });
      try {
        const pagina = await contexto.newPage();
        await pagina.route("**/*", (rota) =>
          new URL(rota.request().url()).origin === new URL(endereco).origin
            ? rota.continue()
            : rota.abort(),
        );
        await pagina.clock.setFixedTime(new Date(agora));
        await pagina.addInitScript((dados) => sessionStorage.setItem("roteiro", dados), exemplo);
        const salvar = async (area: string, png: Buffer, largura: number = formato.detalhe) => {
          const nome = `${area}-${formato.nome}-${tema.nome}.webp`;
          arquivos.set(nome, await webp(pagina, png, largura, nome));
        };

        await pagina.goto(new URL("/?panorama=completo", endereco).href);
        await pagina.locator(".painel-topo p").waitFor();
        await pagina.locator(".painel-topo .painel-foto").waitFor();
        await pagina.locator(".panorama .habitos-andamento").waitFor();
        await pagina.getByText("O jardim dos ventos").first().waitFor();
        const projetos = pagina.locator(".panorama .projetos-do-painel");
        await projetos.locator(".projetos-cartao").nth(2).waitFor();
        await pagina
          .locator('[data-bloco="financas"]')
          .getByText(/3\.456,78/)
          .first()
          .waitFor();
        // A linha de medida em .seu-dia-modelo fica invisível mesmo depois da carga.
        await pagina
          .locator('[data-bloco="dia"] .seu-dia-conteudo .seu-dia-lista button')
          .first()
          .waitFor();
        await estabilizar(pagina);
        // No celular, a foto começa abaixo do aviso de janela estreita e guarda a mesma altura.
        const aviso = await pagina.locator(".aviso-estreito").boundingBox();
        const { width, height } = formato.painel;
        const y = aviso ? Math.ceil(aviso.y + aviso.height) : 0;
        if (y) await pagina.setViewportSize({ width, height: height + y });
        const painel = await pagina.screenshot({
          animations: "disabled",
          clip: { x: 0, y, width, height },
        });
        await salvar("painel", painel, formato.capa);
        if (tema.nome === "claro" && formato.nome === "largo") {
          arquivos.set("compartilhar.png", await compartilhamento(pagina, painel));
        }
        // A paisagem do topo desce até a borda de cima do recorte.
        await pagina.locator(".painel-topo").evaluate((el: HTMLElement) => {
          el.style.visibility = "hidden";
        });
        await salvar("projetos", await projetos.screenshot({ animations: "disabled" }));

        await pagina.setViewportSize({ width: formato.tela, height: 1080 });
        await pagina.goto(new URL(ENDERECOS.tarefas, endereco).href);
        const tarefas = pagina.locator(".tarefas-painel");
        await tarefas.getByText(tituloAtrasado, { exact: true }).first().waitFor();
        await estabilizar(pagina);
        await salvar("tarefas", await tarefas.screenshot({ animations: "disabled" }));

        await pagina.goto(new URL(ENDERECOS.habitos, endereco).href);
        const meta = pagina.getByRole("region", { name: "Meta semanal" });
        await meta.getByRole("img", { name: /Personagem/ }).waitFor();
        await meta.getByRole("progressbar").waitFor();
        await estabilizar(pagina);
        await salvar("habitos", await meta.screenshot({ animations: "disabled" }));
      } finally {
        await contexto.close();
      }
    }
  }
  return arquivos;
}

const temporaria = mkdtempSync(join(tmpdir(), "conheca-"));
const configuracao: InlineConfig = {
  configFile: false,
  envDir: false,
  logLevel: "warn",
  root: join(CASCA, "apps/web/roteiro/memoria"),
  publicDir: join(CASCA, "apps/web/public"),
  cacheDir: join(temporaria, "cache"),
  build: { outDir: join(temporaria, "casca"), emptyOutDir: true },
  preview: { host: "127.0.0.1", port: 5118, strictPort: false },
};
try {
  await build(configuracao);
  const navegador = await chromium.launch();
  try {
    const servidor = await preview(configuracao);
    try {
      const endereco = servidor.resolvedUrls?.local[0];
      if (!endereco) throw new Error("A casca em memória não abriu.");
      const arquivos = await capturar(navegador, endereco);
      // Nenhuma captura substitui a anterior se um dos estados não abriu.
      for (const [nome, arquivo] of arquivos) writeFileSync(join(DESTINO, nome), arquivo);
      console.log(`${arquivos.size} imagens gravadas.`);
    } finally {
      await servidor.close();
    }
  } finally {
    await navegador.close();
  }
} finally {
  rmSync(temporaria, { recursive: true, force: true });
}
