// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { abrir, pausa } from "./janela.ts";

const appDeEnsaio = process.env.MC02_07_ENSAIO;
const pasta = process.env.MC02_07_COMPOSTAS;
const medidor = process.env.MC02_07_MEDIDOR;
const fundos = { branco: "FFFFFF", preto: "000000", colorido: "C05D35" } as const;
type RGB = [number, number, number];

interface Cena {
  imagem: string;
  numeros: [number, number];
  recorte: [number, number, number];
  largura: number;
  faixa: number;
  barra: RGB;
  fundo: RGB;
  erro?: string;
}

function diferenca(a: RGB, b: RGB): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

it.skipIf(!appDeEnsaio || !pasta || !medidor)(
  "captura apenas as duas janelas e mede o título de vidro sobre três fundos comprovados",
  async () => {
    if (!appDeEnsaio || !pasta || !medidor) throw new Error("Falta configurar o ensaio.");
    const referencias = join(pasta, "referencias");
    mkdirSync(referencias, { recursive: true });
    const app = await abrir(appDeEnsaio);
    const janela = (comando: string, valor = "") =>
      app.ordem<{ feito?: boolean; opaca?: boolean; tema?: string }>({
        acao: "janelaDeEnsaio",
        comando,
        valor,
      });
    const medicoes: {
      tema: string;
      fundo: string;
      esperado: RGB;
      fundoCapturado: RGB;
      barra: RGB;
      numeros: [number, number];
      contraste: number;
    }[] = [];
    async function capturar(destino: string): Promise<Cena> {
      const cena = await app.ordem<Cena>({ acao: "janelaDeEnsaio", comando: "capturarJuntas" });
      if (cena.erro) throw new Error(cena.erro);
      expect(cena.numeros).toHaveLength(2);
      expect(cena.numeros[0]).toBe(app.janela);
      expect(cena.numeros[1]).toBeGreaterThan(0);
      expect(cena.numeros[0]).not.toBe(cena.numeros[1]);
      writeFileSync(destino, Buffer.from(cena.imagem, "base64"));
      return cena;
    }
    try {
      expect(await janela("ativar")).toMatchObject({ feito: true });
      await app.ate(
        "location.protocol === 'pacote:' && location.host === 'app' && document.readyState === 'complete'",
      );
      if ((await janela("estado")).opaca) await app.menu("Transparência da barra do título");
      expect((await janela("estado")).opaca).toBe(false);

      for (const tema of ["claro", "grafite"]) {
        await app.js(`document.documentElement.dataset.mcTheme = ${JSON.stringify(tema)}`);
        await expect.poll(async () => (await janela("estado")).tema).toBe(tema);
        for (const [fundo, rgb] of Object.entries(fundos)) {
          expect(await janela("fundo", rgb)).toMatchObject({ feito: true });
          await pausa(350);
          const nome = `${tema}-${fundo}.png`;
          const imagem = join(pasta, nome);
          const referencia = join(referencias, nome);
          const cena = await capturar(imagem);
          const esperado = [
            Number.parseInt(rgb.slice(0, 2), 16),
            Number.parseInt(rgb.slice(2, 4), 16),
            Number.parseInt(rgb.slice(4, 6), 16),
          ] satisfies RGB;
          expect(diferenca(cena.fundo, esperado), `fundo capturado em ${nome}`).toBeLessThanOrEqual(
            3,
          );
          await janela("titulo", "oculto");
          await pausa(220);
          const base = await capturar(referencia);
          await janela("titulo", "visivel");
          expect(base.numeros).toEqual(cena.numeros);
          expect(base.recorte).toEqual(cena.recorte);
          expect(diferenca(cena.barra, base.barra)).toBeLessThanOrEqual(3);
          const saida = execFileSync(
            medidor,
            [
              imagem,
              referencia,
              rgb,
              String(cena.largura),
              String(cena.faixa),
              tema,
              ...cena.recorte.map(String),
            ],
            { encoding: "utf8" },
          );
          const contraste = Number(saida.trim());
          expect(Number.isFinite(contraste)).toBe(true);
          medicoes.push({
            tema,
            fundo,
            esperado,
            fundoCapturado: cena.fundo,
            barra: cena.barra,
            numeros: cena.numeros,
            contraste,
          });
        }
      }
      for (const medicao of medicoes) {
        expect.soft(medicao.contraste, JSON.stringify(medicao)).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      const variacaoDaBarra = Object.fromEntries(
        ["claro", "grafite"].map((tema) => {
          const cores = medicoes
            .filter((medicao) => medicao.tema === tema)
            .map(({ barra }) => barra);
          return [tema, Math.max(0, ...cores.flatMap((a) => cores.map((b) => diferenca(a, b))))];
        }),
      );
      writeFileSync(
        join(pasta, "prova.json"),
        JSON.stringify({ medicoes, variacaoDaBarra }, null, 2),
      );
      await app.fechar();
    }
  },
  60_000,
);
