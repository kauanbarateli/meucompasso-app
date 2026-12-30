import { expect, type Page, test } from "@playwright/test";
import { auditarPagina } from "./auditoria";

/** Rola até cada imagem, como quem lê, e espera o arquivo de verdade chegar. */
async function verImagens(page: Page) {
  for (const imagem of await page.locator("main img").all()) {
    await imagem.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        imagem.evaluate(
          (el: HTMLImageElement) =>
            el.complete && el.naturalWidth > 0 && !el.currentSrc.startsWith("data:"),
        ),
      )
      .toBe(true);
  }
}

test("apresenta tarefas disponíveis e explica o acesso no celular", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/conheca");
  await expect(
    page.getByRole("heading", { name: "Comece o dia sabendo o que falta." }),
  ).toBeVisible();
  await expect(
    page.getByText("O aplicativo é para computador. Abra este endereço no seu para começar."),
  ).toBeVisible();
  await expect(page.getByText("Demonstração com dados fictícios")).toBeVisible();
  await expect(page.getByRole("link", { name: "Criar conta" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /baixar/i })).toHaveCount(0);
});

test("mostra como as tarefas atrasadas, a criação e a reabertura funcionam", async ({ page }) => {
  await page.goto("/conheca");
  for (const titulo of ["O que atrasou não some.", "Anote e siga.", "Concluiu sem querer?"]) {
    await expect(page.getByRole("heading", { name: titulo })).toBeVisible();
  }
  await expect(
    page.getByText("Uma tarefa de ontem que ficou aberta continua à vista, marcada como atrasada."),
  ).toBeVisible();
  await expect(
    page.getByText("Escreva o que precisa fazer e escolha hoje, amanhã ou sem data."),
  ).toBeVisible();
  await expect(page.getByText("Reabra a tarefa no mesmo lugar.")).toBeVisible();
});

test("título, frase e produto cabem na primeira tela em 1440 por 900", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/conheca");
  await page.evaluate(() => document.fonts.ready);
  const abertura = page.locator("main > section").first();
  for (const parte of [
    abertura.locator("h1"),
    abertura.locator("p"),
    abertura.getByRole("link", { name: "Entrar" }),
    abertura.locator("img"),
  ]) {
    const caixa = await parte.first().boundingBox();
    expect(caixa && caixa.y + caixa.height).toBeLessThanOrEqual(900);
  }
});

test("põe o título em duas linhas e alinha os blocos à margem", async ({ page }) => {
  for (const largura of [1440, 1280, 1024]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto("/conheca");
    await page.evaluate(() => document.fonts.ready);
    const linhas = await page.locator("h1").evaluate((el) => ({
      altura: el.getBoundingClientRect().height,
      linha: Number.parseFloat(getComputedStyle(el).lineHeight),
    }));
    expect(Math.round(linhas.altura / linhas.linha)).toBe(2);
    const tamanhos = await page
      .locator("h2")
      .evaluateAll((todos) => todos.map((el) => getComputedStyle(el).fontSize));
    expect(new Set(tamanhos).size).toBe(1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const imagens = page.locator("main img");
  // Abertura, atraso e janela dividem a coluna; o par ocupa a largura toda.
  for (const indice of [0, 1, 2, 4]) {
    const caixa = await imagens.nth(indice).evaluate((el) => {
      const quadro = el.closest(".conheca-cartao") ?? el;
      return quadro.getBoundingClientRect().right;
    });
    expect(Math.abs(caixa - 1340)).toBeLessThanOrEqual(1);
  }
});

/** A raiz sem sessão e /conheca mostram a mesma página. */
const ROTAS = ["/", "/conheca"];

test("o que se vê na primeira tela não espera o load; o resto, sim", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/conheca", { waitUntil: "load" });
  const naPrimeiraTela = await page
    .locator("main img")
    .evaluateAll((todas) => todas.map((el) => el.getBoundingClientRect().top < innerHeight));
  await verImagens(page);
  const antesDoLoad = await page.locator("main img").evaluateAll((todas) => {
    const [navegacao] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    return (todas as HTMLImageElement[]).map((el) => {
      const [arquivo] = performance.getEntriesByName(el.currentSrc);
      return (arquivo?.startTime ?? Number.NaN) < (navegacao?.loadEventEnd ?? 0);
    });
  });
  expect(naPrimeiraTela).toEqual([true, true, false, false, false]);
  expect(antesDoLoad).toEqual(naPrimeiraTela);
});

for (const rota of ROTAS) {
  test(`o endereço canônico de ${rota} é a raiz de APP_ORIGEM`, async ({ request }) => {
    const html = await (await request.get(rota)).text();
    const cabeca = html.slice(0, html.indexOf("</head>"));
    expect(cabeca).toMatch(/<link rel="canonical" href="https:\/\/exemplo\.test\/?"/);
  });
}

// A auditoria automática olha a cor do fundo e não vê a sombra do bloco: aqui se olham os pontos.
for (const tema of ["light", "dark"] as const) {
  for (const largura of [1440, 390]) {
    test(`a legenda se lê sobre a sombra em ${largura}, ${tema}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: largura, height: 900 });
      await page.goto("/conheca");
      await verImagens(page);
      const legenda = page.locator(".conheca-abertura figcaption");
      await legenda.scrollIntoViewIfNeeded();
      const cor = await legenda.evaluate((el) => getComputedStyle(el).color);
      // O fundo sem o texto, no mesmo lugar.
      await legenda.evaluate((el) => {
        el.style.color = "transparent";
      });
      const fundo = (await legenda.screenshot()).toString("base64");
      const contraste = await page.evaluate(
        async ({ cor, fundo }) => {
          const luz = ([r = 0, g = 0, b = 0]: number[]) => {
            const [a = 0, c = 0, d = 0] = [r, g, b].map((canal) => {
              const s = canal / 255;
              return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * a + 0.7152 * c + 0.0722 * d;
          };
          const imagem = new Image();
          imagem.src = `data:image/png;base64,${fundo}`;
          await imagem.decode();
          const tela = new OffscreenCanvas(imagem.width, imagem.height).getContext("2d");
          if (!tela) throw new Error("sem tela de desenho");
          tela.drawImage(imagem, 0, 0);
          const { data } = tela.getImageData(0, 0, imagem.width, imagem.height);
          const texto = luz((cor.match(/[\d.]+/g) ?? []).map(Number));
          // O pior ponto: o mais escuro para texto escuro, o mais claro para texto claro.
          let pior = 21;
          for (let i = 0; i < data.length; i += 4) {
            const ponto = luz([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
            pior = Math.min(
              pior,
              (Math.max(texto, ponto) + 0.05) / (Math.min(texto, ponto) + 0.05),
            );
          }
          return pior;
        },
        { cor, fundo },
      );
      console.log(`OP-10 legenda ${largura} ${tema} contraste=${contraste.toFixed(2)}`);
      expect(contraste).toBeGreaterThanOrEqual(4.5);
    });
  }
}

test("quem não entrou não recebe o JavaScript do Painel", async ({ page }) => {
  const scripts: Promise<string>[] = [];
  page.on("response", (resposta) => {
    if (resposta.request().resourceType() === "script") scripts.push(resposta.text());
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const codigo = await Promise.all(scripts);
  expect(codigo.length).toBeGreaterThan(0);
  // A frase é do Painel, e de mais ninguém.
  expect(codigo.filter((arquivo) => arquivo.includes("Nenhuma tarefa para hoje.")).length).toBe(0);
});

test("no celular não oferece o que só serve no computador", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/conheca");
  await expect(page.locator("main .conheca-acao:visible")).toHaveCount(0);
  await expect(page.getByText(/é para computador/)).toBeInViewport();
});

test("mostra cada imagem em tamanho natural, com o dobro de pontos", async ({ page }) => {
  for (const [largura, recorte] of [
    [1440, "largo"],
    [390, "estreito"],
  ] as const) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto("/conheca");
    const imagens = page.locator("main img");
    await expect(imagens).toHaveCount(5);
    await verImagens(page);
    for (const imagem of await imagens.all()) {
      const lido = await imagem.evaluate((el: HTMLImageElement) => ({
        arquivo: el.currentSrc,
        natural: el.naturalWidth,
        mostrada: el.clientWidth,
        alternativo: el.alt,
      }));
      expect(lido.arquivo).toContain(recorte);
      // Um ponto na tela para dois no arquivo: o texto da interface fica do tamanho do produto.
      expect(Math.abs(lido.natural / 2 - lido.mostrada)).toBeLessThanOrEqual(1);
      expect(lido.alternativo).not.toBe("");
    }
  }
});

test("examina a página nos dois temas e larguras", async ({ page }) => {
  for (const largura of [1440, 390]) {
    for (const tema of ["light", "dark"] as const) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await page.goto("/conheca");
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      const tituloAcesso = page.getByRole("heading", { name: "Feito para o computador." });
      const medidas = await tituloAcesso.evaluate((el) => ({
        tamanho: Number.parseFloat(getComputedStyle(el).fontSize),
        linha: Number.parseFloat(getComputedStyle(el).lineHeight),
      }));
      expect(medidas.linha).toBeGreaterThan(medidas.tamanho);
      expect(await auditarPagina(page)).toEqual([]);
      if (process.env.OP10_CAPTURAS) {
        // As de baixo carregam sob demanda, e a captura da página inteira não rola.
        await verImagens(page);
        // O exame focou cada controle; a captura mostra a página em repouso.
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
          window.scrollTo(0, 0);
        });
        const nome = `${process.env.OP10_CAPTURAS}/conheca-${largura}-${tema}`;
        await page.screenshot({ path: `${nome}-primeira-tela.png` });
        await page.screenshot({ path: `${nome}.png`, fullPage: true });
      }
    }
  }
});

/** Anota quando tudo o que se vê sem rolar está desenhado: folhas de estilo, imagens e fonte. */
function anotarPrimeiraTela() {
  const olhar = () => {
    const imagens = [...document.querySelectorAll<HTMLImageElement>("main img")].filter(
      (imagem) => imagem.getBoundingClientRect().top < innerHeight,
    );
    const estilos = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
    const pronta =
      document.readyState !== "loading" &&
      estilos.every((estilo) => estilo.sheet) &&
      imagens.length > 0 &&
      imagens.every(
        (imagem) =>
          imagem.complete && imagem.naturalWidth > 0 && !imagem.currentSrc.startsWith("data:"),
      );
    if (!pronta) {
      requestAnimationFrame(olhar);
      return;
    }
    void Promise.all([document.fonts.ready, ...imagens.map((imagem) => imagem.decode())]).then(() =>
      requestAnimationFrame(() => {
        document.documentElement.dataset.primeiraTela = String(performance.now());
      }),
    );
  };
  requestAnimationFrame(olhar);
}

for (const rota of ROTAS) {
  test(`mede a abertura de ${rota} com rede limitada`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(anotarPrimeiraTela);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 100,
      downloadThroughput: 1_600_000 / 8,
      uploadThroughput: 750_000 / 8,
    });
    const origens = new Set<string>();
    page.on("request", (pedido) => origens.add(new URL(pedido.url()).origin));
    await page.goto(rota, { waitUntil: "load" });
    const abertura = await page.evaluate(
      () =>
        (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).loadEventEnd,
    );
    const raiz = page.locator("html");
    await expect(raiz).toHaveAttribute("data-primeira-tela");
    const primeiraTela = Number(await raiz.getAttribute("data-primeira-tela"));
    // Sem rolar: o que a primeira visita gasta antes de a pessoa fazer qualquer coisa.
    await page.waitForLoadState("networkidle");
    const bytes = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .reduce(
          (soma, item) => soma + (item as PerformanceResourceTiming).transferSize,
          (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming)
            .transferSize,
        ),
    );
    const js = await page.evaluate(() =>
      (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter((item) => new URL(item.name).pathname.endsWith(".js"))
        .reduce((soma, item) => soma + item.transferSize, 0),
    );
    console.log(
      `OP-10 ${rota} load=${Math.round(abertura)}ms primeira-tela=${Math.round(primeiraTela)}ms transferidos=${bytes}B js=${js}B origens=${[...origens].join(",")}`,
    );
    console.log("RECURSOS " + JSON.stringify(await page.evaluate(() => performance.getEntriesByType("resource").map((r) => { const x = r as PerformanceResourceTiming; return [new URL(x.name).pathname.slice(-45), x.transferSize, Math.round(x.startTime), Math.round(x.responseEnd)]; }))));
    expect([...origens]).toEqual([baseURL]);
    // O critério do ticket: 2 segundos.
    expect(abertura).toBeLessThanOrEqual(2000);
    expect(primeiraTela).toBeLessThanOrEqual(2000);
  });
}
