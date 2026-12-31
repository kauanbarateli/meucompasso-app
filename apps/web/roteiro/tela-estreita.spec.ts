import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

// A barra fixa mostra três atalhos. O painel lista todos os destinos na vertical,
// incluindo Ajustes e Capturas. A navegação de reserva não entra na prova.
const painel = (page: Page) => page.locator("#menu-destinos");
const abrirMenu = (page: Page) => page.getByRole("button", { name: "Abrir menu", exact: true });
async function abrirPainel(page: Page) {
  await abrirMenu(page).press("Enter");
  await expect(page.getByRole("textbox", { name: "Ir para uma área" })).toBeFocused();
}
async function itensDoMenu(page: Page) {
  const itens = await painel(page)
    .locator("a")
    .evaluateAll((links) =>
      links.map((a) => ({
        endereco: a.getAttribute("href") ?? "",
        nome: a.querySelector("span")?.textContent ?? "",
        y: a.getBoundingClientRect().y,
      })),
    );
  expect(
    itens
      .map(({ endereco }) => endereco)
      .filter((href) => href !== "/cofre")
      .sort(),
  ).toEqual(Object.values(ENDERECOS).sort());
  const ys = itens.map(({ y }) => y);
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
  return itens;
}

/** A largura da página e, se ela rola, os elementos que passam da borda fora de área rolável. */
function larguraEQuemPassa() {
  const largura = document.documentElement.scrollWidth;
  const rolaPorDentro = (elemento: Element) => {
    for (let pai = elemento.parentElement; pai && pai !== document.body; pai = pai.parentElement)
      if (getComputedStyle(pai).overflowX !== "visible") return true;
    return false;
  };
  const passam =
    largura <= window.innerWidth
      ? []
      : [...document.querySelectorAll("body *")]
          .filter((um) => um.getBoundingClientRect().right > window.innerWidth + 0.5)
          .filter((um) => !rolaPorDentro(um))
          .slice(0, 8)
          .map((um) => {
            const { left, right } = um.getBoundingClientRect();
            const classes = um.getAttribute("class") ?? "";
            return `${um.tagName.toLowerCase()}.${classes} ${Math.round(left)}-${Math.round(right)}`;
          });
  return { largura, passam };
}

for (const largura of [320, 390, 719]) {
  test(`barra inferior e conteúdo sem corte em ${largura} px`, async ({ page, app }) => {
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    // O nome no rodapé e o aviso são o que se mede, e chegam depois da primeira pintura.
    await expect(page.locator(".conta-rodape-subtitulo")).toBeAttached();
    await expect(
      page.getByRole("status").filter({ hasText: "Esta janela é estreita" }),
    ).toBeVisible();
    const menu = page.locator("aside.menu");
    const principal = page.locator("main");
    const painel = page.getByRole("link", { name: "Painel", exact: true });
    const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
    const conta = abrirMenu(page);
    const caixas = await Promise.all([
      menu.boundingBox(),
      principal.boundingBox(),
      painel.boundingBox(),
      tarefas.boundingBox(),
      conta.boundingBox(),
    ]);
    const [faixa, conteudo, p, t, c] = caixas;
    expect(faixa).not.toBeNull();
    expect(conteudo).not.toBeNull();
    expect(p).not.toBeNull();
    expect(t).not.toBeNull();
    expect(c).not.toBeNull();
    const assistente = await page.locator(".assistente-flutuante").boundingBox();
    expect(assistente).not.toBeNull();
    // A Cápsula reserva 52 px para o assistente e 8 px de intervalo.
    expect(faixa?.width).toBe(Math.min(450, largura - 20 - 52 - 8));
    expect(assistente?.x).toBeCloseTo((faixa?.x ?? 0) + (faixa?.width ?? 0) + 8, 0);
    await page.locator(".assistente-flutuante").click({ trial: true });
    expect(conteudo?.y).toBe(0);
    expect(faixa?.y).toBeGreaterThan(780);
    expect(t?.x).toBeGreaterThan(p?.x ?? largura);
    expect(c?.x).toBeLessThan(p?.x ?? 0);
    const dimensoes = await page.evaluate(() => {
      const main = document.querySelector("main");
      const aviso = [...document.querySelectorAll<HTMLElement>('[role="status"]')].find((el) =>
        el.textContent?.includes("Esta janela é estreita"),
      );
      const texto = aviso?.querySelector("span");
      if (!main || !texto) throw new Error("Conteúdo ou aviso ausente.");
      return {
        janela: innerWidth,
        documento: document.documentElement.scrollWidth,
        largura: main.clientWidth,
        conteudo: main.scrollWidth,
        alturaTexto: texto.getBoundingClientRect().height,
        linha: parseFloat(getComputedStyle(texto).lineHeight),
      };
    });
    expect(dimensoes.documento).toBeLessThanOrEqual(dimensoes.janela);
    expect(dimensoes.conteudo).toBeLessThanOrEqual(dimensoes.largura);
    expect(dimensoes.alturaTexto).toBeLessThanOrEqual(dimensoes.linha * 2 + 1);
    // O panorama usa margens de 16 px e, a 719 px, duas colunas separadas por 20 px.
    const cartao = page.locator(".panorama .tarefas-de-hoje");
    await expect(cartao).toBeVisible();
    const bloco = await cartao.boundingBox();
    expect(bloco?.width).toBe(largura === 719 ? (largura - 32 - 20) / 2 : largura - 32);
    const adicionar = page.getByRole("button", { name: "Adicionar tarefa" }).first();
    await expect(adicionar).toBeVisible();
    const botao = await adicionar.boundingBox();
    expect((botao?.x ?? largura) + (botao?.width ?? largura)).toBeLessThanOrEqual(largura);
  });
}

test("em 720 px a barra já fica embaixo e libera a largura do conteúdo", async ({ page, app }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await app.abrir();
  const faixa = await page.locator("aside.menu").boundingBox();
  const conteudo = await page.locator("main").boundingBox();
  expect(faixa?.width).toBe(450);
  expect(faixa?.y).toBeGreaterThan(780);
  expect(conteudo?.x).toBe(0);
  expect(conteudo?.y).toBe(0);
});

test("faixa estreita mantém a ordem de navegação por teclado", async ({ page, app }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  const links = painel(page).getByRole("link");
  await expect(links).toHaveCount(3);
  await links.first().focus();
  for (const [i, href] of [ENDERECOS.painel, ENDERECOS.tarefas, ENDERECOS.agenda].entries()) {
    await expect(links.nth(i)).toHaveAttribute("href", href);
    await expect(links.nth(i)).toBeFocused();
    await page.keyboard.press("ArrowRight");
  }
  await expect(links.first()).toBeFocused();
  await abrirPainel(page);
  await itensDoMenu(page);
  await page.keyboard.press("Escape");
  await expect(abrirMenu(page)).toBeFocused();
});

const inteiroNoMenu = (page: Page, endereco: string) =>
  painel(page)
    .locator(`a[href="${endereco}"]`)
    .evaluate((el) => {
      const nav = el.closest("nav")?.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return (
        !!nav && r.x >= nav.x && r.right <= nav.right && r.top >= nav.top && r.bottom <= nav.bottom
      );
    });

test("a tela atual mantém o foco inteiro quando o menu foi rolado", async ({ page, app }) => {
  await page.setViewportSize({ width: 320, height: 550 });
  await app.abrir();
  await abrirPainel(page);
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => painel(page).evaluate((nav) => nav.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("ArrowDown");
  await expect(painel(page).locator('[aria-current="page"]')).toBeFocused();
  await expect.poll(() => inteiroNoMenu(page, ENDERECOS.painel)).toBe(true);
});

for (const [titulo, ultimo] of [
  ["contador que chega depois da pessoa rolar não desloca o menu", true],
  ["contador tardio mantém visível o vizinho até a pessoa mexer no menu", false],
] as const) {
  test(titulo, async ({ page, app }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 550 });
    await app.abrir();
    await abrirPainel(page);
    const itens = await itensDoMenu(page);
    const destino = itens.at(ultimo ? -1 : -2);
    if (!destino) throw new Error("Falta destino.");
    await page.keyboard.press("ArrowUp");
    if (!ultimo) await page.keyboard.press("ArrowUp");
    await expect.poll(() => inteiroNoMenu(page, destino.endereco)).toBe(true);
    const menu = painel(page);
    const antes = await menu.evaluate((nav) => nav.scrollTop);
    expect(antes).toBeGreaterThan(0);
    const tarefas = menu.locator('a[href="/tarefas"]');
    await expect(tarefas.locator(".menu-contador")).toHaveCount(0);
    await tarefas.evaluate(async (link) => {
      const contador = document.createElement("span");
      contador.className = "menu-contador";
      contador.textContent = "123";
      link.append(contador);
      await new Promise<void>((ok) =>
        requestAnimationFrame(() => requestAnimationFrame(() => ok())),
      );
    });
    expect(await menu.evaluate((nav) => nav.scrollTop)).toBe(antes);
    expect(await inteiroNoMenu(page, destino.endereco)).toBe(true);
  });
}

for (const tema of ["light", "dark"] as const) {
  test(`em 320 o menu rola por dentro, com o contador, pelo teclado (${tema})`, async ({
    page,
    app,
  }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 900 });
    await app.abrir();
    for (let i = 0; i < 12; i++) await app.tarefaDeOntem(`Tarefa sintética ${i + 1}`);
    await page.reload();
    await expect(page.locator(".menu-contador")).toHaveText("12");
    await abrirPainel(page);
    const itens = await itensDoMenu(page);
    for (const atual of itens) {
      const destino = painel(page).locator(`a[href="${atual.endereco}"]`);
      await destino.press("Enter");
      await expect(page).toHaveURL((url) => url.pathname === atual.endereco);
      await expect(abrirMenu(page)).toBeVisible();
      await abrirPainel(page);
      await expect(destino).toHaveAttribute("aria-current", "page");
      for (const [tecla, ordem] of [
        ["ArrowDown", itens],
        ["ArrowUp", [...itens].reverse()],
      ] as const) {
        await page.getByRole("textbox", { name: "Ir para uma área" }).focus();
        for (const item of ordem) {
          await page.keyboard.press(tecla);
          const link = painel(page).locator(`a[href="${item.endereco}"]`);
          await expect(link).toBeFocused();
          await expect.poll(() => inteiroNoMenu(page, item.endereco), item.nome).toBe(true);
          await expect(link).toHaveCSS("outline-style", "solid");
          await expect(link).toHaveCSS("outline-width", "3px");
        }
      }
      await destino.focus();
      await expect.poll(() => inteiroNoMenu(page, atual.endereco)).toBe(true);
      expect(await page.evaluate(larguraEQuemPassa)).toEqual({ largura: 320, passam: [] });
      await capturarParaAprovacao(page, {
        ticket: "MC14-01",
        titulo: "Menu em tela estreita",
        tela: "menu",
        estado: atual.nome,
        tema: tema === "dark" ? "grafite" : "claro",
        largura: 320,
      });
    }
    await page.keyboard.press("Escape");
    await expect(abrirMenu(page)).toBeFocused();
    await page.goto("/ajustes/areas");
    await expect(page.locator(".areas-linha").first()).toBeVisible();
    expect(await page.evaluate(larguraEQuemPassa)).toEqual({ largura: 320, passam: [] });
  });
}

test("bloco cheio em 320 mantém título, contador e ação dentro do cartão", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  for (let i = 0; i < 12; i++) await app.tarefaDeOntem(`Tarefa sintética ${i + 1}`);
  await page.reload();
  const bloco = page.locator(".tarefas-de-hoje");
  await expect(bloco.getByRole("listitem")).toHaveCount(12);
  await expect(bloco.locator(".bloco-contador")).toHaveText("0 de 12 concluídas");
  const medidas = await bloco.evaluate((el) => {
    const cabecalho = el.querySelector<HTMLElement>(".bloco-cabecalho");
    const titulo = cabecalho?.querySelector<HTMLElement>("h3");
    const contador = cabecalho?.querySelector<HTMLElement>(".bloco-contador");
    const progresso = cabecalho?.querySelector<HTMLElement>("progress");
    const acao = cabecalho?.querySelector<HTMLElement>(".bloco-acao");
    if (!cabecalho || !titulo || !contador || !progresso || !acao)
      throw new Error("Cabeçalho incompleto");
    const medir = (alvo: HTMLElement) => {
      const r = alvo.getBoundingClientRect();
      return { x: r.x, y: r.y, direita: r.right, fim: r.bottom, altura: r.height };
    };
    return {
      caixa: medir(el as HTMLElement),
      cabecalho: medir(cabecalho),
      titulo: medir(titulo),
      contador: medir(contador),
      progresso: medir(progresso),
      acao: medir(acao),
      linha: Number.parseFloat(getComputedStyle(titulo).lineHeight),
      scroll: document.documentElement.scrollWidth,
    };
  });
  expect(medidas.titulo.altura).toBeLessThanOrEqual(medidas.linha + 1);
  for (const parte of [medidas.titulo, medidas.contador, medidas.progresso, medidas.acao]) {
    expect(parte.y).toBeGreaterThanOrEqual(medidas.caixa.y);
    expect(parte.fim).toBeLessThanOrEqual(medidas.cabecalho.fim);
    expect(parte.x).toBeGreaterThanOrEqual(medidas.caixa.x);
    expect(parte.direita).toBeLessThanOrEqual(medidas.caixa.direita);
  }
  expect(medidas.scroll).toBeLessThanOrEqual(320);
});

// Medir dos dois lados da troca de fonte, com o arquivo realmente preso na rede.
for (const largura of [320, 390]) {
  for (const tema of ["light", "dark"] as const) {
    test(`a fonte não move o aviso nem a página em ${largura} px · ${tema}`, async ({
      page: primeira,
      app,
      casca,
      browser,
    }) => {
      test.skip(casca !== "next", "A fonte está embutida no pacote local.");
      await app.abrir();
      const limpo = await browser.newContext({
        baseURL: new URL(primeira.url()).origin,
        storageState: await primeira.context().storageState(),
        viewport: { width: largura, height: 900 },
        colorScheme: tema,
      });
      const page = await limpo.newPage();
      let liberar = () => {};
      const espera = new Promise<void>((resolver) => {
        liberar = resolver;
      });
      let fontes = 0;
      await page.route("**/*", async (rota) => {
        if (rota.request().resourceType() === "font") {
          fontes++;
          await espera;
        }
        await rota.continue();
      });
      const medir = () =>
        page.evaluate(() => {
          const aviso = document.querySelector(".aviso-estreito")?.getBoundingClientRect();
          const topo = document.querySelector(".painel-cabecalho")?.getBoundingClientRect();
          if (!aviso || !topo) throw new Error("Falta o aviso ou o cabeçalho do Painel.");
          return { altura: aviso.height, fim: aviso.bottom, inicio: topo.top };
        });
      try {
        await page.goto("/", { waitUntil: "domcontentloaded" });
        await expect(
          page.getByRole("status").filter({ hasText: "Esta janela é estreita" }),
        ).toBeVisible();
        await expect(page.locator(".painel-cabecalho")).toBeVisible();
        await expect.poll(() => fontes).toBeGreaterThan(0);
        await page.waitForFunction(() => document.fonts.status === "loading");
        const antes = await medir();
        liberar();
        await page.evaluate(async () => {
          await document.fonts.ready;
          if (![...document.fonts].some((fonte) => fonte.status === "loaded"))
            throw new Error("Nenhuma fonte terminou de carregar.");
        });
        expect(await medir()).toEqual(antes);
      } finally {
        liberar();
        await page.unrouteAll({ behavior: "wait" });
        await limpo.close();
      }
    });
  }
}

test("a lista e as subpáginas de Ajustes rolam acima da Cápsula", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/i }).click();
  const lista = page.locator(".ajustes-lista");
  await expect(lista).toBeVisible();
  for (const [width, height] of [
    [900, 600],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    const conferir = async () => {
      const barra = await page.locator("aside.menu").boundingBox();
      const conteudo = await page.locator("main").boundingBox();
      expect((conteudo?.y ?? 0) + (conteudo?.height ?? height)).toBeLessThanOrEqual(barra?.y ?? 0);
    };
    await conferir();
    const atalhos = lista.locator('a[href="/ajustes/atalhos"]');
    await atalhos.press("Enter");
    await expect(page.locator(".atalhos li").first()).toBeVisible();
    await conferir();
    await page.locator(".ajustes-voltar").press("Enter");
    await expect(atalhos).toBeFocused();
  }
});
