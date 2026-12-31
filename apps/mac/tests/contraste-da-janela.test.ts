// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { abrir, capturar, pausa } from "./janela.ts";

const appDeEnsaio = process.env.MC02_07_ENSAIO;
const capturas = process.env.MC02_07_CAPTURAS;
const medidor = process.env.MC02_07_MEDIDOR;
const fundos = {
  claro: "F7F7F7",
  escuro: "181818",
  colorido: "C05D35",
} as const;

interface Estado {
  numero: number;
  opaca: boolean;
  largura: number;
  faixa: number;
  tema: string;
  telaCheia: boolean;
  entrouEmTelaCheia: number;
  saiuDaTelaCheia: number;
}

it.skipIf(!appDeEnsaio || !capturas || !medidor)(
  "mede o contraste do título nos doze cenários",
  async () => {
    if (!appDeEnsaio || !capturas || !medidor) throw new Error("Falta configurar o ensaio.");
    const referencias = join(capturas, "referencias");
    mkdirSync(referencias, { recursive: true });
    const app = await abrir(appDeEnsaio);
    const janela = (comando: string, valor = "") =>
      app.ordem<Estado & { feito?: boolean }>({ acao: "janelaDeEnsaio", comando, valor });
    const medicoes: {
      tema: string;
      fundo: string;
      rgb: string;
      vidro: boolean;
      largura: number;
      faixa: number;
      contraste: number;
    }[] = [];
    try {
      expect(await janela("ativar")).toMatchObject({ feito: true });
      await app.ate(
        "location.protocol === 'pacote:' && location.host === 'app' && document.readyState === 'complete'",
      );
      for (const tema of ["claro", "grafite"]) {
        await app.js(`document.documentElement.dataset.mcTheme = ${JSON.stringify(tema)}`);
        await conferirAte(async () => expect((await janela("estado")).tema).toBe(tema));
        for (const [fundo, rgb] of Object.entries(fundos)) {
          expect(await janela("fundo", rgb)).toMatchObject({ feito: true });
          for (const vidro of [true, false]) {
            const estado = await janela("estado");
            expect(estado.tema).toBe(tema);
            if (estado.opaca === vidro) await app.menu("Transparência da barra do título");
            const ativo = await janela("estado");
            expect(ativo.opaca).toBe(!vidro);
            expect(Number.isInteger(ativo.numero) && ativo.numero > 0).toBe(true);
            app.janela = ativo.numero;
            const nome = `${tema}-fundo-${fundo}-${vidro ? "vidro" : "solido"}`;
            const imagem = join(capturas, `${nome}.png`);
            const referencia = join(referencias, `${nome}.png`);
            await pausa(350);
            capturar(app, imagem);
            await janela("titulo", "oculto");
            await pausa(220);
            capturar(app, referencia);
            await janela("titulo", "visivel");
            const saida = execFileSync(
              medidor,
              [imagem, referencia, rgb, String(ativo.largura), String(ativo.faixa), tema],
              { encoding: "utf8" },
            );
            const contraste = Number(saida.trim());
            expect(Number.isFinite(contraste)).toBe(true);
            medicoes.push({
              tema,
              fundo,
              rgb,
              vidro,
              largura: ativo.largura,
              faixa: ativo.faixa,
              contraste,
            });
          }
        }
      }

      for (const medicao of medicoes) {
        expect.soft(medicao.contraste, JSON.stringify(medicao)).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      writeFileSync(join(capturas, "medicoes.json"), JSON.stringify(medicoes, null, 2));
      await app.fechar();
    }
  },
  60_000,
);

it.skipIf(!appDeEnsaio || !capturas)(
  "completa a ida e a volta da tela cheia na janela de ensaio",
  async () => {
    if (!appDeEnsaio || !capturas) throw new Error("Falta configurar o ensaio.");
    mkdirSync(capturas, { recursive: true });
    const app = await abrir(appDeEnsaio);
    const janela = (comando: string) =>
      app.ordem<Estado & { feito?: boolean }>({ acao: "janelaDeEnsaio", comando });
    try {
      expect(await janela("ativar")).toMatchObject({ feito: true });
      await app.ate(
        "location.protocol === 'pacote:' && location.host === 'app' && document.readyState === 'complete'",
      );
      const inicial = await janela("estado");
      expect(inicial.telaCheia).toBe(false);
      await app.menu("Entrar em tela cheia");
      await conferirAte(async () => {
        const estado = await janela("estado");
        expect(estado.telaCheia).toBe(true);
        expect(estado.entrouEmTelaCheia).toBe(inicial.entrouEmTelaCheia + 1);
      });
      const entrou = await janela("estado");
      expect(Number.isInteger(entrou.numero) && entrou.numero > 0).toBe(true);
      app.janela = entrou.numero;
      capturar(app, join(capturas, "tela-cheia.png"));

      expect(await janela("alternarTelaCheia")).toMatchObject({ feito: true });
      await conferirAte(async () => {
        const estado = await janela("estado");
        expect(estado.telaCheia).toBe(false);
        expect(estado.saiuDaTelaCheia).toBe(inicial.saiuDaTelaCheia + 1);
        expect(estado.largura).toBe(inicial.largura);
      });
      writeFileSync(
        join(capturas, "tela-cheia.json"),
        JSON.stringify({ inicial, entrou, saiu: await janela("estado") }, null, 2),
      );
    } finally {
      await app.fechar();
    }
  },
  30_000,
);

async function conferirAte(conferir: () => Promise<void>) {
  for (let tentativa = 0; tentativa < 50; tentativa++) {
    try {
      await conferir();
      return;
    } catch {
      await pausa(120);
    }
  }
  await conferir();
}
