import { mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** Na captura do Linux, variaram 8 de 460.800 pixels, em até 1 nível de cor. */
export async function conferirPixelsDaCaptura(
  page: Page,
  atual: Buffer,
  referencia: Buffer,
  contexto: string,
  deltaMaximo = 1,
  ignorarVariacaoDeUm = false,
) {
  const medidas = await page.evaluate(
    async ({ atual, referencia }) => {
      async function pixels(base64: string) {
        const imagem = new Image();
        imagem.src = `data:image/png;base64,${base64}`;
        await imagem.decode();
        const canvas = document.createElement("canvas");
        canvas.width = imagem.naturalWidth;
        canvas.height = imagem.naturalHeight;
        const contexto = canvas.getContext("2d");
        if (!contexto) throw new Error("A captura precisa de um canvas 2D.");
        contexto.drawImage(imagem, 0, 0);
        return contexto.getImageData(0, 0, canvas.width, canvas.height);
      }

      const [a, b] = await Promise.all([pixels(atual), pixels(referencia)]);
      const dimensoes = { atual: [a.width, a.height], referencia: [b.width, b.height] };
      let diferentes = 0;
      let maiorDelta = 0;
      let diferentesAcimaDeUm = 0;
      let alfaDiferente = 0;
      if (a.width === b.width && a.height === b.height) {
        for (let i = 0; i < a.data.length; i += 4) {
          let delta = 0;
          for (let canal = i; canal < i + 3; canal++) {
            delta = Math.max(delta, Math.abs((a.data[canal] ?? 0) - (b.data[canal] ?? 0)));
          }
          if (delta > 0) diferentes += 1;
          if (delta > 1) diferentesAcimaDeUm += 1;
          maiorDelta = Math.max(maiorDelta, delta);
          if (a.data[i + 3] !== b.data[i + 3]) alfaDiferente += 1;
        }
      }
      return { dimensoes, diferentes, diferentesAcimaDeUm, maiorDelta, alfaDiferente };
    },
    { atual: atual.toString("base64"), referencia: referencia.toString("base64") },
  );

  const diagnostico = `${contexto}: ${JSON.stringify(medidas)}`;
  expect(medidas.dimensoes.atual, diagnostico).toEqual(medidas.dimensoes.referencia);
  expect(medidas.alfaDiferente, diagnostico).toBe(0);
  if (ignorarVariacaoDeUm) {
    expect(medidas.diferentesAcimaDeUm, diagnostico).toBeLessThanOrEqual(8);
  } else {
    expect(medidas.maiorDelta, diagnostico).toBeLessThanOrEqual(deltaMaximo);
    expect(medidas.diferentes, diagnostico).toBeLessThanOrEqual(8);
  }
}

/** Metadados públicos da imagem usada na página local de aprovação. */
export interface CapturaParaAprovacao {
  ticket: string;
  titulo: string;
  tela: string;
  estado: string;
  tema: "claro" | "grafite";
  largura: number;
  no?: string;
  figma?: string;
}

export function caminhoDaCaptura(captura: CapturaParaAprovacao): string {
  const parte = (valor: string) => {
    const limpo = valor
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!limpo) throw new Error("Identificação da captura vazia.");
    return limpo;
  };
  if (!/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/.test(captura.ticket)) throw new Error("Ticket inválido.");
  if (!Number.isSafeInteger(captura.largura) || captura.largura < 1)
    throw new Error("Largura inválida.");
  return `${captura.ticket}/${parte(captura.tela)}-${parte(captura.estado)}-${captura.tema}-${captura.largura}.png`;
}

const PASTA = fileURLToPath(new URL("../../../test-results/capturas/", import.meta.url));

/** O índice é compartilhado pelos trabalhadores; o arquivo de trava protege a atualização. */
async function registrar(captura: CapturaParaAprovacao, arquivo: string, pasta: string) {
  const trava = join(pasta, ".indice.lock");
  let aberta: Awaited<ReturnType<typeof open>> | undefined;
  for (let tentativa = 0; tentativa < 200 && !aberta; tentativa++) {
    try {
      aberta = await open(trava, "wx");
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code !== "EEXIST") throw erro;
      await new Promise((resolver) => setTimeout(resolver, 50));
    }
  }
  if (!aberta) throw new Error("Não foi possível reservar o índice de capturas.");
  try {
    const caminho = join(pasta, "indice.json");
    let registros: (CapturaParaAprovacao & { arquivo: string })[] = [];
    try {
      registros = JSON.parse(await readFile(caminho, "utf8"));
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code !== "ENOENT") throw erro;
    }
    registros = registros.filter((item) => item.arquivo !== arquivo);
    registros.push({ ...captura, arquivo });
    registros.sort((a, b) => a.arquivo.localeCompare(b.arquivo));
    const temporario = join(pasta, `.indice-${process.pid}.json`);
    await writeFile(temporario, `${JSON.stringify(registros, null, 2)}\n`);
    await rename(temporario, caminho);
  } finally {
    await aberta.close();
    await unlink(trava);
  }
}

/** Nada é gravado fora da rodada de aprovação. */
export async function capturarParaAprovacao(
  alvo: Page | Locator,
  captura: CapturaParaAprovacao,
  opcoes: { fullPage?: boolean; style?: string; diretorio?: string; timeout?: number } = {},
) {
  if (process.env.CAPTURAS !== "1") return;
  const pagina = "context" in alvo ? alvo : alvo.page();
  if (pagina.context()?.browser()?.browserType().name() === "webkit") return;
  const arquivo = caminhoDaCaptura(captura);
  const { diretorio = PASTA, ...imagem } = opcoes;
  const destino = join(diretorio, arquivo);
  await mkdir(dirname(destino), { recursive: true });
  if ("context" in alvo) {
    await alvo.screenshot({ path: destino, animations: "disabled", ...imagem });
  } else {
    await alvo.screenshot({
      path: destino,
      animations: "disabled",
      ...(imagem.style ? { style: imagem.style } : {}),
      ...(imagem.timeout !== undefined ? { timeout: imagem.timeout } : {}),
    });
  }
  await registrar(captura, arquivo, diretorio);
}

/** Registra o estado atual nos tamanhos comuns e devolve a tela como estava. */
export async function capturarVariantes(
  page: Page,
  dados: Omit<CapturaParaAprovacao, "tema" | "largura">,
  larguras: readonly number[] = [1440, 320],
) {
  if (process.env.CAPTURAS !== "1") return;
  const anterior = page.viewportSize();
  const { temaAnterior, escuro, movimentoReduzido } = await page.evaluate(() => ({
    temaAnterior: document.documentElement.getAttribute("data-mc-theme"),
    escuro: matchMedia("(prefers-color-scheme: dark)").matches,
    movimentoReduzido: matchMedia("(prefers-reduced-motion: reduce)").matches,
  }));
  try {
    for (const tema of ["claro", "grafite"] as const) {
      await page.emulateMedia({
        colorScheme: tema === "claro" ? "light" : "dark",
        reducedMotion: "reduce",
      });
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      for (const largura of larguras) {
        await page.setViewportSize({ width: largura, height: 900 });
        await capturarParaAprovacao(page, { ...dados, tema, largura });
      }
    }
  } finally {
    if (anterior) await page.setViewportSize(anterior);
    await page.evaluate((tema) => {
      if (tema === null) document.documentElement.removeAttribute("data-mc-theme");
      else document.documentElement.setAttribute("data-mc-theme", tema);
    }, temaAnterior);
    await page.emulateMedia({
      colorScheme: escuro ? "dark" : "light",
      reducedMotion: movimentoReduzido ? "reduce" : "no-preference",
    });
  }
}
