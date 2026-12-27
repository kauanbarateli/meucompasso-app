import { expect, test } from "./casca.ts";

test("a névoa permanece atrás das letras do título e da data", async ({
  page,
  app,
  casca,
}, info) => {
  test.skip(casca !== "memoria", "O cenário usa a pessoa sintética.");
  await app.abrir();
  // A saudação e a data só aparecem depois da primeira leitura da conta.
  await expect(page.locator(".painel-cabecalho h1 span").first()).toBeVisible();
  await expect(page.locator(".painel-cabecalho p").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const falhas: object[] = [];
  for (const largura of [320, 390, 720, 1000, 1440]) {
    await page.setViewportSize({ width: largura, height: 900 });
    for (const tema of ["claro", "grafite"]) {
      const areas = await page.evaluate((tema) => {
        document.documentElement.setAttribute("data-mc-theme", tema);
        const titulo = document.querySelector<HTMLElement>(".painel-cabecalho h1");
        const data = document.querySelector<HTMLElement>(".painel-cabecalho p");
        const texto = titulo?.querySelector("span");
        if (!titulo || !data || !texto) throw new Error("Cabeçalho ausente.");
        texto.textContent = "Boa tarde, Maximilianosupercomprido.";
        const textoData = data.querySelector("span") ?? data;
        textoData.textContent = "segunda-feira, 20 de dezembro de 2027";
        return [titulo, data].map((el) => {
          const caixa = el.getBoundingClientRect();
          const x = Math.max(caixa.x, 0),
            y = Math.max(caixa.y, 0);
          return {
            x,
            y,
            width: Math.min(caixa.right, innerWidth) - x,
            height: Math.min(caixa.bottom, innerHeight) - y,
            cor: getComputedStyle(el).color,
          };
        });
      }, tema);
      const comNevoa = (await page.screenshot()).toString("base64");
      const estilo = await page.addStyleTag({
        content:
          ".painel-cabecalho::before, .painel-cabecalho h1::before, .painel-cabecalho p::before { visibility: hidden !important; }",
      });
      const semNevoa = (await page.screenshot()).toString("base64");
      await page.evaluate(() => {
        for (const seletor of [".painel-cabecalho h1", ".painel-cabecalho p"]) {
          const el = document.querySelector<HTMLElement>(seletor);
          if (el) el.style.color = "rgb(0, 255, 0)";
        }
      });
      const fundo = (await page.screenshot()).toString("base64");
      await page.evaluate(() => {
        for (const seletor of [".painel-cabecalho h1", ".painel-cabecalho p"])
          document.querySelector<HTMLElement>(seletor)?.style.removeProperty("color");
      });
      await estilo.evaluate((el) => {
        el.parentNode?.removeChild(el);
      });
      const diferencas = await page.evaluate(
        async ({ comNevoa, semNevoa, fundo, areas }) => {
          const carregar = async (dados: string) => {
            const img = new Image();
            img.src = `data:image/png;base64,${dados}`;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (!ctx) throw new Error("Canvas indisponível.");
            ctx.drawImage(img, 0, 0);
            return ctx;
          };
          const com = await carregar(comNevoa),
            sem = await carregar(semNevoa),
            base = await carregar(fundo);
          const escala = com.canvas.width / innerWidth;
          return areas.map((area) => {
            const x = Math.floor(area.x * escala),
              y = Math.floor(area.y * escala),
              w = Math.ceil(area.width * escala),
              h = Math.ceil(area.height * escala);
            const a = com.getImageData(x, y, w, h).data,
              b = sem.getImageData(x, y, w, h).data,
              c = base.getImageData(x, y, w, h).data;
            const cor = (area.cor.match(/\d+/g) ?? []).map(Number);
            let letras = 0,
              alteradas = 0;
            const amostras: number[][] = [];
            for (let i = 0; i < b.length; i += 4) {
              if (b[i] !== cor[0] || b[i + 1] !== cor[1] || b[i + 2] !== cor[2]) continue;
              if (c[i] !== 0 || c[i + 1] !== 255 || c[i + 2] !== 0) continue;
              const pixel = i / 4;
              const px = pixel % w,
                py = Math.floor(pixel / w);
              if (escala >= 2 && (px === 0 || px === w - 1 || py === 0 || py === h - 1)) continue;
              const inteiro = [-1, 1, -w, w].every((desvio) => {
                const j = (pixel + desvio) * 4;
                return (
                  c[j] === 0 &&
                  c[j + 1] === 255 &&
                  c[j + 2] === 0 &&
                  b[j] === cor[0] &&
                  b[j + 1] === cor[1] &&
                  b[j + 2] === cor[2]
                );
              });
              if (escala >= 2 && !inteiro) continue;
              letras++;
              if (a[i] !== cor[0] || a[i + 1] !== cor[1] || a[i + 2] !== cor[2]) {
                alteradas++;
                if (amostras.length < 3)
                  amostras.push([
                    a[i] ?? 0,
                    a[i + 1] ?? 0,
                    a[i + 2] ?? 0,
                    b[i] ?? 0,
                    b[i + 1] ?? 0,
                    b[i + 2] ?? 0,
                    c[i] ?? 0,
                    c[i + 1] ?? 0,
                    c[i + 2] ?? 0,
                  ]);
              }
            }
            return { letras, alteradas, amostras };
          });
        },
        { comNevoa, semNevoa, fundo, areas },
      );
      for (const [linha, medido] of diferencas.entries()) {
        expect(medido.letras).toBeGreaterThan(0);
        if (medido.alteradas)
          falhas.push({ motor: info.project.name, largura, tema, linha, ...medido });
      }
    }
  }
  expect(falhas, JSON.stringify(falhas)).toEqual([]);
});
