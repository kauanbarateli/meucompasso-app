import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

/**
 * Os itens do menu como estão na tela. Quem diz quais telas existem é o registro, e a ordem é a que
 * se vê: um módulo novo entra nestes casos sem ninguém escrever o nome dele aqui.
 */
async function itensDoMenu(page: Page) {
  const itens = await page.locator(".menu nav a").evaluateAll((links) =>
    links.map((link) => ({
      endereco: link.getAttribute("href") ?? "",
      nome: link.querySelector("span")?.textContent ?? "",
      x: link.getBoundingClientRect().x,
    })),
  );
  // Ajustes é a conta, no canto; Capturas só entra no menu enquanto se está nela.
  const foraDoMenu: string[] = [ENDERECOS.ajustes, ENDERECOS.capturas];
  const registradas = Object.values<string>(ENDERECOS).filter((um) => !foraDoMenu.includes(um));
  expect(itens.map(({ endereco }) => endereco).sort()).toEqual(registradas.sort());
  // O Tab anda na ordem do documento: ela tem de ser a visual, da esquerda para a direita.
  expect(itens.map(({ x }) => x)).toEqual(itens.map(({ x }) => x).sort((a, b) => a - b));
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
  test(`faixa superior e conteúdo sem corte em ${largura} px`, async ({ page, app }) => {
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
    const conta = page.getByRole("link", { name: /minha conta/i });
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
    expect(faixa?.width).toBe(largura);
    expect(conteudo?.y).toBeGreaterThanOrEqual((faixa?.y ?? 0) + (faixa?.height ?? 0));
    expect(t?.x).toBeGreaterThan(p?.x ?? largura);
    expect(c?.x).toBeGreaterThan(t?.x ?? largura);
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
    const bloco = await page.locator(".tarefas-de-hoje").boundingBox();
    expect(bloco?.width).toBe(largura - 24);
    const adicionar = page.getByRole("button", { name: "Adicionar tarefa" }).first();
    await expect(adicionar).toBeVisible();
    const botao = await adicionar.boundingBox();
    expect((botao?.x ?? largura) + (botao?.width ?? largura)).toBeLessThanOrEqual(largura);
  });
}

test("em 720 px o menu segue lateral", async ({ page, app }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await app.abrir();
  const faixa = await page.locator("aside.menu").boundingBox();
  const conteudo = await page.locator("main").boundingBox();
  expect(faixa?.width).toBe(216);
  expect(conteudo?.x).toBe(216);
  expect(conteudo?.y).toBe(0);
});

test("faixa estreita mantém a ordem de navegação por teclado", async ({
  page,
  app,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  const menu = page.locator("aside.menu");
  const link = (endereco: string) => menu.locator(`a[href="${endereco}"]`);
  const itens = await itensDoMenu(page);
  expect(itens[0]?.endereco).toBe(ENDERECOS.painel);
  await link(ENDERECOS.painel).focus();

  const tecla = browserName === "webkit" ? "Alt+Tab" : "Tab";
  // Depois do último item vem a conta.
  for (const endereco of [...itens.slice(1).map((um) => um.endereco), ENDERECOS.ajustes]) {
    await page.keyboard.press(tecla);
    await expect(link(endereco)).toBeFocused();
  }
});

/** O link está inteiro dentro do menu, com a folga do anel de foco, e nada o cobre. */
const inteiroNoMenu = (page: Page, endereco: string) =>
  page.evaluate((destino) => {
    const nav = document.querySelector(".menu nav");
    const link = nav?.querySelector(`a[href="${destino}"]`);
    if (!nav || !link) return false;
    const fora = nav.getBoundingClientRect();
    const dentro = link.getBoundingClientRect();
    const meio = dentro.y + dentro.height / 2;
    return (
      dentro.left - 4 >= fora.left - 0.5 &&
      dentro.right + 4 <= fora.right + 0.5 &&
      dentro.top - 4 >= fora.top - 0.5 &&
      dentro.bottom + 4 <= fora.bottom + 0.5 &&
      [dentro.left + 2, dentro.right - 2].every((x) =>
        link.contains(document.elementFromPoint(x, meio)),
      )
    );
  }, endereco);

test("a tela atual mantém o foco inteiro quando o menu foi rolado", async ({ page, app }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  // O aviso só aparece depois de o observador da própria tela ajustar o menu hidratado.
  await page.addInitScript(() => {
    const Observador = window.ResizeObserver;
    window.ResizeObserver = class extends Observador {
      private registrarMenu: (alvo: Element) => void;

      constructor(avisar: ResizeObserverCallback) {
        let menu: Element | undefined;
        super((entradas, observador) => {
          avisar.call(observador, entradas, observador);
          if (menu && entradas.some(({ target }) => target === menu))
            menu.setAttribute("data-roteiro-ajuste-inicial", "concluido");
        });
        this.registrarMenu = (alvo) => {
          menu = alvo;
        };
      }

      override observe(alvo: Element, opcoes?: ResizeObserverOptions) {
        if (alvo.matches(".menu nav")) this.registrarMenu(alvo);
        super.observe(alvo, opcoes);
      }
    };
  });
  await app.abrir();
  const menu = page.locator(".menu nav");
  const painel = menu.locator(`a[href="${ENDERECOS.painel}"]`);
  await expect(painel).toHaveAttribute("aria-current", "page");
  await expect(menu).toHaveAttribute("data-roteiro-ajuste-inicial", "concluido");
  await menu.evaluate((nav) => {
    nav.scrollLeft = nav.scrollWidth;
  });
  expect(await menu.evaluate((nav) => nav.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  await painel.focus();
  await expect(painel).toBeFocused();
  await expect.poll(() => inteiroNoMenu(page, ENDERECOS.painel)).toBe(true);
});

test("contador que chega depois da pessoa rolar não desloca o menu", async ({ page, app }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.addInitScript(() => {
    const Observador = window.ResizeObserver;
    window.ResizeObserver = class extends Observador {
      private registrarMenu: (alvo: Element) => void;

      constructor(avisar: ResizeObserverCallback) {
        let menu: Element | undefined;
        super((entradas, observador) => {
          avisar.call(observador, entradas, observador);
          if (menu && entradas.some(({ target }) => target === menu))
            menu.setAttribute("data-roteiro-ajuste-inicial", "concluido");
        });
        this.registrarMenu = (alvo) => {
          menu = alvo;
        };
      }

      override observe(alvo: Element, opcoes?: ResizeObserverOptions) {
        if (alvo.matches(".menu nav")) this.registrarMenu(alvo);
        super.observe(alvo, opcoes);
      }
    };
  });
  await app.abrir();
  const menu = page.locator(".menu nav");
  await expect(menu).toHaveAttribute("data-roteiro-ajuste-inicial", "concluido");
  const titulo = page.locator(".painel-cabecalho h1");
  await titulo.focus();
  await expect(titulo).toBeFocused();
  await menu.hover();
  await page.mouse.wheel(150, 0);
  await expect.poll(() => menu.evaluate((nav) => nav.scrollLeft)).toBeGreaterThan(0);
  const antes = await menu.evaluate(
    (nav) =>
      new Promise<number>((resolver) => {
        let anterior = nav.scrollLeft;
        let iguais = 0;
        const medir = () => {
          const atual = nav.scrollLeft;
          iguais = atual === anterior ? iguais + 1 : 0;
          anterior = atual;
          if (iguais >= 3) resolver(atual);
          else requestAnimationFrame(medir);
        };
        requestAnimationFrame(medir);
      }),
  );

  const medidas = await menu.evaluate(async (nav) => {
    const item = nav.querySelector<HTMLElement>("a:last-child");
    if (!item) throw new Error("Menu sem itens.");
    const largura = item.getBoundingClientRect().width;
    await new Promise<void>((resolve) => {
      const observador = new ResizeObserver(() => {
        if (item.getBoundingClientRect().width === largura) return;
        observador.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      observador.observe(item);
      const contador = document.createElement("span");
      contador.className = "menu-contador";
      contador.textContent = "12345";
      item.append(contador);
    });
    return { larguraAntes: largura, larguraDepois: item.getBoundingClientRect().width };
  });
  expect(medidas.larguraDepois).toBeGreaterThan(medidas.larguraAntes);
  expect(await menu.evaluate((nav) => nav.scrollLeft)).toBe(antes);
});

test("contador que chega tarde mantém inteiro o vizinho da tela atual", async ({ page, app }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.addInitScript(() => {
    const Observador = window.ResizeObserver;
    window.ResizeObserver = class extends Observador {
      private registrarMenu: (alvo: Element) => void;
      constructor(avisar: ResizeObserverCallback) {
        let menu: Element | undefined;
        super((entradas, observador) => {
          avisar.call(observador, entradas, observador);
          if (menu && entradas.some(({ target }) => target === menu))
            menu.setAttribute("data-roteiro-ajuste-inicial", "concluido");
          if (menu && entradas.some(({ target }) => target.parentElement === menu)) {
            const medidas = Number(menu.getAttribute("data-roteiro-medidas") ?? 0);
            menu.setAttribute("data-roteiro-medidas", String(medidas + 1));
          }
        });
        this.registrarMenu = (alvo) => {
          menu = alvo;
        };
      }
      override observe(alvo: Element, opcoes?: ResizeObserverOptions) {
        if (alvo.matches(".menu nav")) this.registrarMenu(alvo);
        super.observe(alvo, opcoes);
      }
    };
  });
  await app.abrir();
  const itens = await itensDoMenu(page);
  const ultimo = itens.at(-1);
  const vizinho = itens.at(-2);
  if (!ultimo || !vizinho) throw new Error("O menu tem menos de duas telas.");
  await page.goto(ultimo.endereco);
  const menu = page.locator(".menu nav");
  await expect(menu).toHaveAttribute("data-roteiro-ajuste-inicial", "concluido");
  await expect.poll(() => inteiroNoMenu(page, ultimo.endereco)).toBe(true);
  await expect.poll(() => inteiroNoMenu(page, vizinho.endereco)).toBe(true);
  const tarefas = menu.locator(`a[href="${ENDERECOS.tarefas}"]`);
  await expect(tarefas.locator(".menu-contador")).toHaveCount(0);
  const medidasAntes = Number(await menu.getAttribute("data-roteiro-medidas"));
  await tarefas.evaluate((link) => {
    const contador = document.createElement("span");
    contador.className = "menu-contador";
    contador.textContent = "12";
    link.append(contador);
  });
  await expect(tarefas.locator(".menu-contador")).toHaveText("12");
  await expect
    .poll(async () => Number(await menu.getAttribute("data-roteiro-medidas")))
    .toBeGreaterThan(medidasAntes);
  await expect
    .poll(() => inteiroNoMenu(page, ultimo.endereco), "atual depois do contador")
    .toBe(true);
  await expect
    .poll(() => inteiroNoMenu(page, vizinho.endereco), "vizinho depois do contador")
    .toBe(true);
  const medidasDepois = Number(await menu.getAttribute("data-roteiro-medidas"));
  await tarefas.locator(".menu-contador").evaluate((contador) => {
    contador.textContent = "12345";
  });
  await expect(tarefas.locator(".menu-contador")).toHaveText("12345");
  await expect
    .poll(async () => Number(await menu.getAttribute("data-roteiro-medidas")))
    .toBeGreaterThan(medidasDepois);
  await expect
    .poll(() => inteiroNoMenu(page, ultimo.endereco), "atual após outra mudança")
    .toBe(true);
  await expect
    .poll(() => inteiroNoMenu(page, vizinho.endereco), "vizinho após outra mudança")
    .toBe(true);
});

for (const tema of ["light", "dark"] as const) {
  test(`em 320 o menu rola por dentro, com o contador, pelo teclado (${tema})`, async ({
    page,
    app,
    browserName,
  }) => {
    // Cada tela como a atual, de ponta a ponta e de volta: o prazo cresce com o menu.
    test.slow();
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 900 });
    await app.abrir();
    for (let i = 0; i < 12; i++) await app.tarefaDeOntem(`Tarefa sintética ${i + 1}`);
    await page.reload();
    await expect(page.locator(".menu-contador")).toHaveText("12");
    // Com a largura vão a tela e o que passa da borda: o relatório diz o que não encolheu.
    const semRolagemDaPagina = async () =>
      expect(await page.evaluate(larguraEQuemPassa), new URL(page.url()).pathname).toEqual({
        largura: 320,
        passam: [],
      });
    await semRolagemDaPagina();
    for (const link of await page.locator(".menu nav a").all()) {
      expect((await link.boundingBox())?.height).toBe(44);
    }

    const tecla = browserName === "webkit" ? "Alt+Tab" : "Tab";
    const voltar = browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab";
    const itens = await itensDoMenu(page);
    const item = (endereco: string) => page.locator(`.menu nav a[href="${endereco}"]`);
    // Com cada tela como a atual, o foco anda de ponta a ponta e volta.
    for (const atual of itens) {
      const link = item(atual.endereco);
      await link.press("Enter");
      await expect(link).toHaveAttribute("aria-current", "page");
      await page.locator(".menu nav a").first().focus();
      const conferir = async ({ endereco, nome }: (typeof itens)[number], passo: string) => {
        await expect(item(endereco)).toBeFocused();
        await expect
          .poll(() => inteiroNoMenu(page, endereco), `${atual.nome}: ${passo} ${nome}`)
          .toBe(true);
        const anel = await page.evaluate(() => {
          const estilo = getComputedStyle(document.activeElement as Element);
          return `${estilo.outlineStyle} ${estilo.outlineWidth}`;
        });
        expect(anel).toBe("solid 3px");
      };
      for (const [posicao, proximo] of itens.entries()) {
        if (posicao) await page.keyboard.press(tecla);
        await conferir(proximo, "foco em");
      }
      for (const anterior of [...itens].reverse().slice(1)) {
        await page.keyboard.press(voltar);
        await conferir(anterior, "volta a");
      }
      // Sem o foco no menu, a tela atual segue à vista.
      await page.getByRole("link", { name: /minha conta/i }).focus();
      await expect
        .poll(() => inteiroNoMenu(page, atual.endereco), `${atual.nome} à vista`)
        .toBe(true);
      await semRolagemDaPagina();
      await capturarParaAprovacao(page, {
        ticket: "MC14-01",
        titulo: "Menu em tela estreita",
        tela: "menu",
        estado: atual.nome,
        tema: tema === "dark" ? "grafite" : "claro",
        largura: 320,
      });
    }
    // Abrindo a tela do último item, ele aparece inteiro no lugar dele, sem cobrir o vizinho.
    const vizinho = itens.at(-2);
    const ultimo = itens.at(-1);
    if (!vizinho || !ultimo) throw new Error("O menu tem menos de duas telas.");
    await page.goto(ultimo.endereco);
    await expect(page.locator(".menu-contador")).toHaveText("12");
    await expect.poll(() => inteiroNoMenu(page, ultimo.endereco), "ao abrir").toBe(true);
    await expect
      .poll(() => inteiroNoMenu(page, vizinho.endereco), "ao abrir, o vizinho")
      .toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await semRolagemDaPagina();
    // Tela sem item no menu: também cabe. Pela raiz dos Ajustes, porque a casca de memória não
    // carrega os arquivos dela num endereço de dois níveis.
    await page.goto("/ajustes");
    await expect(page.locator(".areas-linha").first()).toBeVisible();
    await semRolagemDaPagina();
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
  await expect(bloco.locator(".bloco-contador")).toHaveText("12 tarefas em aberto");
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
