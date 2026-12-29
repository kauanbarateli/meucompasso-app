import { expect, test } from "./casca.ts";

for (const largura of [390, 1280, 1440, 1728]) {
  for (const tema of ["light", "dark"] as const) {
    test(`contraste do cabeçalho sobre a foto em ${largura} ${tema}`, async ({
      page,
      app,
      casca,
    }) => {
      test.skip(casca !== "memoria", "A pessoa sintética está disponível na casca em memória.");
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await page.clock.install({ time: new Date("2027-03-16T12:00:00Z") });
      await app.abrir();
      await page.evaluate(() => document.fonts.ready);
      const cabecalho = page.locator(".painel-cabecalho");
      await expect(cabecalho.locator("p")).toBeVisible();
      await cabecalho.locator("img").evaluate((imagem) => (imagem as HTMLImageElement).decode());
      for (const amostra of largura === 1440 || largura === 390
        ? ["gravura", "clara", "escura", "colorida"]
        : ["gravura"]) {
        if (amostra !== "gravura")
          await cabecalho.locator("img").evaluate(async (img, amostra) => {
            if (!(img instanceof HTMLImageElement)) throw new Error("Sem imagem");
            const quadro = document.createElement("canvas");
            quadro.width = 800;
            quadro.height = 300;
            const pincel = quadro.getContext("2d");
            if (!pincel) throw new Error("Sem canvas");
            const cores = pincel.createLinearGradient(0, 0, 200, 300);
            cores.addColorStop(0, "#ff1860");
            cores.addColorStop(0.4, "#00f8ae");
            cores.addColorStop(1, "#1531ff");
            pincel.fillStyle =
              amostra === "clara" ? "white" : amostra === "escura" ? "black" : cores;
            pincel.fillRect(0, 0, 800, 300);
            img.closest("header")?.classList.add("painel-cabecalho--capa");
            img.src = quadro.toDataURL();
            await img.decode();
          }, amostra);
        const regioes = await cabecalho.evaluate((raiz) => {
          const elementos = [raiz.querySelector("h1"), raiz.querySelector("p")];
          return elementos.map((el) => {
            if (!(el instanceof HTMLElement)) throw new Error("Texto do cabeçalho ausente.");
            const faixa = document.createRange();
            // Só as letras saem da amostra. A camada de contraste fica sobre a foto.
            const texto = el.querySelector("span");
            if (!texto) throw new Error("Texto ausente");
            faixa.selectNodeContents(texto);
            const caixa = faixa.getBoundingClientRect();
            const cor = getComputedStyle(el).color;
            texto.style.visibility = "hidden";
            return { x: caixa.x, y: caixa.y, width: caixa.width, height: caixa.height, cor };
          });
        });
        const imagem = (await page.screenshot()).toString("base64");
        const valores = await page.evaluate(
          async ({ dados, regioes }) => {
            const imagem = new Image();
            imagem.src = `data:image/png;base64,${dados}`;
            await imagem.decode();
            const canvas = document.createElement("canvas");
            canvas.width = imagem.width;
            canvas.height = imagem.height;
            const contexto = canvas.getContext("2d", { willReadFrequently: true });
            if (!contexto) throw new Error("Canvas indisponível.");
            contexto.drawImage(imagem, 0, 0);
            const escala = imagem.width / window.innerWidth;
            const lum = (r: number, g: number, b: number) =>
              [r, g, b].reduce((soma, canal, indice) => {
                const x = canal / 255;
                return (
                  soma +
                  (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) *
                    ([0.2126, 0.7152, 0.0722][indice] ?? 0)
                );
              }, 0);
            return regioes.map((regiao) => {
              const cor = (regiao.cor.match(/\d+/g) ?? []).map(Number);
              const frente = lum(cor[0] ?? 0, cor[1] ?? 0, cor[2] ?? 0);
              const pixels = contexto.getImageData(
                Math.floor(regiao.x * escala),
                Math.floor(regiao.y * escala),
                Math.ceil(regiao.width * escala),
                Math.ceil(regiao.height * escala),
              ).data;
              let minimo = Infinity;
              let maximo = 0;
              for (let i = 0; i < pixels.length; i += 4) {
                const fundo = lum(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0);
                const contraste =
                  (Math.max(frente, fundo) + 0.05) / (Math.min(frente, fundo) + 0.05);
                minimo = Math.min(minimo, contraste);
                maximo = Math.max(maximo, contraste);
              }
              return { minimo, maximo };
            });
          },
          { dados: imagem, regioes },
        );
        await cabecalho.locator("h1 span,p span").evaluateAll((els) => {
          for (const el of els)
            if (el instanceof HTMLElement) el.style.removeProperty("visibility");
        });
        if (process.env.CAPTURAS_PAINEL)
          console.log("COR", JSON.stringify({ tema, largura, amostra, valores }));
        for (const valor of valores)
          expect(valor.minimo, JSON.stringify(valores)).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
}

test("tabela de contraste do título e da data longa em todas as larguras", async ({
  page,
  app,
  casca,
}, info) => {
  test.skip(casca !== "memoria", "A tabela usa a pessoa sintética em memória.");
  test.setTimeout(120_000);
  await page.clock.install({ time: new Date("2027-03-16T18:00:00Z") });
  await app.abrir();
  // A saudação e a data só aparecem depois da primeira leitura da conta.
  await expect(page.locator(".painel-cabecalho h1 span").first()).toBeVisible();
  await expect(page.locator(".painel-cabecalho p").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page
    .locator(".painel-cabecalho img")
    .evaluate((imagem) => (imagem as HTMLImageElement).decode());
  const falhas: object[] = [];
  const nomes = ["Marta", "Fernanda", "Maximilianoo", "Maximilianosupercomprido"];
  expect(nomes.map((nome) => nome.length)).toEqual([5, 8, 12, 24]);
  for (const largura of [320, 390, 720, 1000, 1280, 1440]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.locator(".painel-cabecalho").scrollIntoViewIfNeeded();
    for (const tema of ["claro", "grafite"]) {
      for (const nome of nomes) {
        const areas = await page.evaluate(
          ({ tema, nome }) => {
            document.documentElement.setAttribute("data-mc-theme", tema);
            const titulo = document.querySelector<HTMLElement>(".painel-cabecalho h1");
            const data = document.querySelector<HTMLElement>(".painel-cabecalho p");
            const span = titulo?.querySelector("span");
            if (!titulo || !data || !span) throw new Error("Cabeçalho ausente");
            span.textContent = `Boa tarde, ${nome}.`;
            const ctx = document.createElement("canvas").getContext("2d");
            if (!ctx) throw new Error("Canvas indisponível");
            ctx.font = getComputedStyle(data).font;
            const formato = new Intl.DateTimeFormat("pt-BR", {
              timeZone: "UTC",
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            });
            let texto = "",
              maior = 0;
            for (let dia = 0; dia < 365; dia++) {
              const valor = formato.format(new Date(Date.UTC(2027, 0, dia + 1)));
              const largura = ctx.measureText(valor).width;
              if (largura > maior) {
                maior = largura;
                texto = valor;
              }
            }
            const textoData = data.querySelector("span") ?? data;
            textoData.textContent = texto;
            const medir = (el: HTMLElement, conteudo: Element) => {
              const faixa = document.createRange();
              faixa.selectNodeContents(conteudo);
              const texto = faixa.getBoundingClientRect();
              const caixa = el.getBoundingClientRect();
              const x = Math.max(texto.x, caixa.x, 0);
              const y = Math.max(texto.y, caixa.y, 0);
              return {
                x,
                y,
                width: Math.min(texto.right, caixa.right, innerWidth) - x,
                height: Math.min(texto.bottom, caixa.bottom, innerHeight) - y,
                cor: getComputedStyle(conteudo).color,
              };
            };
            return { titulo: medir(titulo, span), data: medir(data, textoData) };
          },
          { tema, nome },
        );
        const comTexto = (await page.screenshot({ animations: "disabled" })).toString("base64");
        await page.evaluate(() => {
          for (const seletor of [".painel-cabecalho h1 span", ".painel-cabecalho p span"]) {
            const el = document.querySelector<HTMLElement>(seletor);
            if (el) el.style.visibility = "hidden";
          }
        });
        const semTexto = (await page.screenshot({ animations: "disabled" })).toString("base64");
        await page.evaluate(() => {
          for (const seletor of [".painel-cabecalho h1 span", ".painel-cabecalho p span"])
            document.querySelector<HTMLElement>(seletor)?.style.removeProperty("visibility");
        });
        const contrastes = await page.evaluate(
          async ({ comTexto, semTexto, areas }) => {
            const carregar = async (dados: string) => {
              const img = new Image();
              img.src = `data:image/png;base64,${dados}`;
              await img.decode();
              const canvas = document.createElement("canvas");
              canvas.width = img.width;
              canvas.height = img.height;
              const ctx = canvas.getContext("2d", { willReadFrequently: true });
              if (!ctx) throw new Error("Canvas indisponível");
              ctx.drawImage(img, 0, 0);
              return ctx;
            };
            const frente = await carregar(comTexto);
            const fundo = await carregar(semTexto);
            const escala = frente.canvas.width / innerWidth;
            const lum = (r: number, g: number, b: number) =>
              [r, g, b].reduce((s, c, i) => {
                const x = c / 255;
                return (
                  s +
                  (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) *
                    ([0.2126, 0.7152, 0.0722][i] ?? 0)
                );
              }, 0);
            const medir = (area: typeof areas.titulo) => {
              const x = Math.floor(area.x * escala),
                y = Math.floor(area.y * escala),
                w = Math.ceil(area.width * escala),
                h = Math.ceil(area.height * escala);
              const a = frente.getImageData(x, y, w, h).data,
                b = fundo.getImageData(x, y, w, h).data;
              const cor = (area.cor.match(/\d+/g) ?? []).map(Number);
              const tinta = lum(cor[0] ?? 0, cor[1] ?? 0, cor[2] ?? 0);
              let minimo = Infinity,
                contagem = 0;
              for (let i = 0; i < a.length; i += 4) {
                if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) continue;
                const base = lum(b[i] ?? 0, b[i + 1] ?? 0, b[i + 2] ?? 0);
                minimo = Math.min(
                  minimo,
                  (Math.max(tinta, base) + 0.05) / (Math.min(tinta, base) + 0.05),
                );
                contagem++;
              }
              if (!contagem) throw new Error("Nenhuma letra medida");
              return minimo;
            };
            return { titulo: medir(areas.titulo), data: medir(areas.data) };
          },
          { comTexto, semTexto, areas },
        );
        if (contrastes.titulo < 4.5 || contrastes.data < 4.5)
          falhas.push({ motor: info.project.name, largura, tema, nome, ...contrastes });
      }
    }
  }
  expect(falhas, JSON.stringify(falhas)).toEqual([]);
});

test("as ações do canto não cobrem a saudação nem ficam cobertas", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A geometria é a mesma nas duas cascas.");
  await app.abrir();
  await expect(page.locator(".painel-cabecalho h1 span")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const largura of [320, 390, 720, 768, 999, 1000, 1280, 1440]) {
    await page.setViewportSize({ width: largura, height: 900 });
    const botoes = await page.locator(".painel-cabecalho").evaluate((raiz) => {
      const titulo = raiz.querySelector("h1");
      const texto = titulo?.querySelector("span");
      if (!titulo || !texto) throw new Error("Cabeçalho ausente.");
      texto.textContent = "Boa tarde, Maximilianosupercomprido.";
      const saudacao = titulo.getBoundingClientRect();
      return [...raiz.querySelectorAll(".painel-acoes button")].map((botao) => {
        const caixa = botao.getBoundingClientRect();
        const meio = caixa.left + caixa.width / 2;
        return {
          sobreASaudacao:
            caixa.left < saudacao.right &&
            caixa.right > saudacao.left &&
            caixa.top < saudacao.bottom &&
            caixa.bottom > saudacao.top,
          coberto: [caixa.top + 4, caixa.bottom - 4].some(
            (y) => !botao.contains(document.elementFromPoint(meio, y)),
          ),
        };
      });
    });
    expect(botoes.length, `${largura} px`).toBeGreaterThan(0);
    for (const botao of botoes)
      expect(botao, `${largura} px`).toEqual({ sobreASaudacao: false, coberto: false });
  }
});

test("o canto segue o quadro 3-190: o sino e depois Capturar, na tela e no teclado", async ({
  page,
  app,
  casca,
  browserName,
}) => {
  test.skip(casca !== "memoria", "A ordem é a mesma nas duas cascas.");
  await app.abrir();
  const botoes = page.locator(".painel-acoes button");
  await expect(botoes).toHaveCount(3);
  // O quadro não tem Pendentes: ele vem antes, sem separar o sino de Capturar.
  const nomes = [/^Pendentes/, /^Avisos/, /^Capturar$/];
  for (const [indice, nome] of nomes.entries())
    await expect(botoes.nth(indice)).toHaveAccessibleName(nome);
  const esquerdas = await botoes.evaluateAll((todos) =>
    todos.map((botao) => botao.getBoundingClientRect().left),
  );
  expect(esquerdas).toEqual([...esquerdas].sort((a, b) => a - b));
  const tecla = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await botoes.first().focus();
  for (const indice of [1, 2]) {
    await page.keyboard.press(tecla);
    await expect(botoes.nth(indice)).toBeFocused();
  }
});
