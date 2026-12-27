/**
 * Coberta é como a página com conta nasce: se o arquivo de estilo não chegar, se o trecho do
 * HTML falhar ou se não houver JavaScript, nada da conta aparece.
 */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A cobertura é da casca web.");

const conteudo = (page: Page) => page.locator("[data-com-conta]");
const titulo = (page: Page) => page.getByRole("heading", { name: "Tarefas de hoje" });
/** Pelo texto, e não pelo papel: coberto, o título continua no documento. */
const escrito = (page: Page) => page.locator("h3", { hasText: "Tarefas de hoje" });

const mudarVisibilidade = (page: Page, estado: "hidden" | "visible") =>
  page.evaluate((valor) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => valor });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  }, estado);

async function noPainel(page: Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  return pessoa;
}

async function trocarDeConta(page: Page, { titular }: Acesso, origem: string) {
  await page.request.post("/api/sair", { headers: { origin: origem }, form: { conta: titular } });
  await entrar(await page.context().newPage(), await criarConta());
}

const reterScripts = (page: Page) =>
  page.route("**/_next/static/**/*.js", () => new Promise(() => {}));

test("toda página com dados sai do serviço coberta, e só ela", async ({ page }) => {
  await noPainel(page);
  for (const caminho of [
    ENDERECOS.painel,
    ENDERECOS.tarefas,
    ENDERECOS.ajustes,
    "/primeiro-acesso",
  ]) {
    const html = await (await page.request.get(caminho)).text();
    expect(html, caminho).toContain('<div data-com-conta="" data-sessao-por-conferir="">');
    expect(html, caminho).toContain("<noscript>");
  }
  for (const caminho of ["/entrar", "/termos", "/privacidade", "/conheca"]) {
    const html = await (await page.request.get(caminho)).text();
    expect(html, caminho).not.toContain("data-sessao-por-conferir");
  }
});

test("sem o arquivo de estilo, o que era de A não aparece a B", async ({ page, baseURL }) => {
  await page.route("**/*.css", (rota) => rota.abort());
  const pessoa = await noPainel(page);
  await expect(titulo(page)).toBeVisible();
  await mudarVisibilidade(page, "hidden");
  await expect(escrito(page)).toBeHidden();
  await trocarDeConta(page, pessoa, baseURL as string);

  const recusa = page.waitForResponse("**/api/v1/consultas/minhaConta");
  await mudarVisibilidade(page, "visible");
  expect((await recusa).status()).toBe(401);

  await expect(escrito(page)).toBeHidden();
});

for (const [onde, depoisDe] of [
  ["no começo", "(function () {"],
  ["no meio", 'document.addEventListener("visibilitychange", aoMudar);'],
] as const) {
  test(`o trecho do HTML falha ${onde}: a página continua coberta`, async ({ page }) => {
    await noPainel(page);
    let mexidas = 0;
    await page.route(
      (endereco) => endereco.pathname === ENDERECOS.painel,
      async (rota) => {
        const resposta = await rota.fetch();
        const html = await resposta.text();
        if (html.includes(depoisDe)) mexidas += 1;
        const comFalha = html.replace(depoisDe, `${depoisDe} throw new Error("falha de prova");`);
        await rota.fulfill({ response: resposta, body: comFalha });
      },
    );
    await reterScripts(page);
    await page.reload({ waitUntil: "commit" });
    await expect(escrito(page)).toBeAttached();

    expect(mexidas).toBe(1);
    await expect(escrito(page)).toBeHidden();
  });
}

test("sem JavaScript, fica coberta e diz o motivo", async ({ page, browser, baseURL }) => {
  await noPainel(page);
  const semJs = await browser.newContext({
    baseURL: baseURL as string,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const aba = await semJs.newPage();
  await aba.goto(ENDERECOS.painel);

  await expect(escrito(aba)).toBeHidden();
  // O localizador por texto do Playwright pula o que está em `noscript`.
  const motivo = aba.locator("noscript > p");
  await expect(motivo).toBeVisible();
  expect(await motivo.textContent()).toBe("O aplicativo precisa do JavaScript para abrir.");
  await semJs.close();
});

test("na abertura normal nada fica coberto em quadro nenhum", async ({ page }) => {
  await noPainel(page);
  await page.addInitScript(() => {
    const anotado = window as unknown as { quadros: number; cobertos: number };
    anotado.quadros = 0;
    anotado.cobertos = 0;
    const olhar = () => {
      const achado = Array.from(document.querySelectorAll("[data-com-conta] h3")).find(
        (titulo) => !titulo.closest('[aria-hidden="true"]'),
      );
      if (achado) {
        anotado.quadros += 1;
        if (getComputedStyle(achado).visibility !== "visible") anotado.cobertos += 1;
      }
      requestAnimationFrame(olhar);
    };
    requestAnimationFrame(olhar);
  });
  // Só o HTML: o que descobre não pode esperar o resto do código.
  await reterScripts(page);
  await page.reload({ waitUntil: "commit" });
  await expect(titulo(page)).toBeVisible();
  await expect(conteudo(page)).not.toHaveAttribute("data-sessao-por-conferir");
  await page.waitForTimeout(300);

  const visto = await page.evaluate(() => {
    const { quadros, cobertos } = window as unknown as { quadros: number; cobertos: number };
    return { quadros, cobertos };
  });
  expect(visto.quadros).toBeGreaterThan(0);
  expect(visto.cobertos).toBe(0);

  // A mesma observação tem de acusar uma cobertura de sessão aplicada de novo.
  await conteudo(page).evaluate((tela) => tela.setAttribute("data-sessao-por-conferir", ""));
  try {
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { cobertos: number }).cobertos))
      .toBeGreaterThan(0);
  } finally {
    await conteudo(page).evaluate((tela) => tela.removeAttribute("data-sessao-por-conferir"));
  }
});

/** Recarrega com o código segurado, faz o que a pessoa faria nesse intervalo e só então o solta. */
async function antesDaCarga(page: Page, fazer: () => Promise<void>) {
  let liberar = () => {};
  const espera = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  await page.route("**/_next/static/**/*.js", async (rota) => {
    await espera;
    await rota.continue().catch(() => {});
  });
  try {
    await page.reload({ waitUntil: "commit" });
    await fazer();
  } finally {
    liberar();
  }
}

for (const [qual, endereco, onde, nome] of [
  ["o + do bloco", "/", ".tarefas-de-hoje .bloco-acao button", "Nova tarefa"],
  ["Adicionar do bloco vazio", "/", ".tarefas-de-hoje .tarefas-vazio button", "Nova tarefa"],
  ["Capturar", "/", ".captura-botao", "Capturar"],
  ["o sino", "/", ".avisos-sino", "Central de avisos"],
  ["Buscar", "/", ".busca-botao", /^Buscar no /],
  ["o assistente", "/", ".assistente-flutuante", "Timbro"],
  ["o título de Tarefas", "/", ".tarefas-de-hoje .bloco-titulo-botao", "Tarefas"],
  [
    "Nova conta em Finanças",
    "/financas",
    '.financas-cabecalho >> role=button[name="Nova conta"]',
    "Adicionar conta",
  ],
  [
    "Novo curso em Estudos",
    "/estudos",
    '.estudos-cabecalho >> role=button[name="Novo curso"]',
    "Novo curso",
  ],
  // O topo de Tarefas também leva o sino: o botão é escolhido pelo nome.
  [
    "Nova tarefa em Tarefas",
    "/tarefas",
    '.tarefas-topo >> role=button[name="Nova tarefa"]',
    "Nova tarefa",
  ],
] as const) {
  test(`em rede lenta, ${qual} abre a janela quando o código chega`, async ({ page }) => {
    await noPainel(page);
    await page.goto(endereco);
    await expect(page.locator("html[data-vigia]")).toBeAttached();
    const botao = page.locator(onde);
    const janela = page.getByRole("dialog", { name: nome, exact: typeof nome === "string" });
    await antesDaCarga(page, async () => {
      await expect(botao).toHaveAttribute("aria-busy", "true");
      await botao.click();
      await expect(janela).toBeHidden();
    });
    await expect(janela).toBeVisible();
    await page.keyboard.press("Escape");
    // O clique guardado vale uma vez, e o botão já não está em espera.
    await expect(janela).toBeHidden();
    await expect(botao).not.toHaveAttribute("aria-busy");
    await page.unrouteAll({ behavior: "wait" });
  });
}

for (const [opcao, nome] of [
  ["Conta a pagar", "Adicionar conta"],
  ["Valor a receber", "Adicionar valor a receber"],
  ["Lançamento", "Novo lançamento"],
  ["Transferência", "Transferência"],
  ["Cartão", "Adicionar cartão"],
  ["Compra no cartão", "Compra no cartão"],
] as const) {
  test(`em rede lenta, Criar ${opcao} abre quando o código chega`, async ({ page }) => {
    await noPainel(page);
    await page.goto("/financas");
    await expect(page.locator("html[data-vigia]")).toBeAttached();
    const menu = page.locator("details.financas-criar");
    const botao = menu.getByRole("button", { name: opcao, exact: true });
    const janela = page.getByRole("dialog", { name: nome, exact: true });
    await antesDaCarga(page, async () => {
      await menu.locator("summary").click();
      await expect(botao).toHaveAttribute("aria-busy", "true");
      await botao.click();
      await expect(janela).toBeHidden();
    });
    await expect(janela).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(janela).toBeHidden();
    await menu.locator("summary").click();
    await expect(botao).not.toHaveAttribute("aria-busy");
    await page.unrouteAll({ behavior: "wait" });
  });
}

test("em rede lenta, Pendentes clicado antes do código leva às capturas", async ({ page }) => {
  await noPainel(page);
  const botao = page.getByRole("button", { name: /^Pendentes/ });
  await antesDaCarga(page, async () => {
    await expect(botao).toHaveAttribute("aria-busy", "true");
    await botao.click();
    await expect(page).not.toHaveURL(/\/capturas$/);
  });
  await expect(page).toHaveURL(/\/capturas$/);
  await page.unrouteAll({ behavior: "wait" });
});

test("em rede lenta, Quadro clicado antes do código troca a visão", async ({ page }) => {
  await noPainel(page);
  await page.goto("/tarefas");
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  const quadro = page.getByRole("button", { name: "Quadro", exact: true });
  await antesDaCarga(page, async () => {
    await expect(quadro).toHaveAttribute("aria-busy", "true");
    await quadro.click();
    await expect(quadro).toHaveAttribute("aria-pressed", "false");
  });
  await expect(quadro).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/visualizacao=quadro/);
  await page.unrouteAll({ behavior: "wait" });
});

test("em rede lenta, a tarefa marcada antes do código é concluída uma vez só", async ({
  page,
  app,
}) => {
  await app.abrir();
  await app.tarefaDeOntem("Marcada antes da carga");
  const enviados: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().endsWith("/api/v1/comandos")) enviados.push(pedido.postData() ?? "");
  });
  const caixa = page.locator(".tarefas-de-hoje input[type=checkbox]");
  await antesDaCarga(page, async () => {
    await expect(caixa).toHaveAttribute("aria-busy", "true");
    await caixa.click();
    await expect(caixa).toHaveAttribute("data-clique-guardado", "");
    await expect(caixa).not.toBeChecked();
    // A segunda vez pede o mesmo. Pelo teclado: girando, a caixa não fica parada para o ponteiro.
    await caixa.press("Space");
    await expect(caixa).not.toBeChecked();
    // Outro botão depois não desfaz a marcação pedida.
    await page.locator(".avisos-sino").click();
    expect(enviados).toHaveLength(0);
  });
  await expect(page.getByRole("dialog", { name: "Central de avisos" })).toBeVisible();
  await expect.poll(() => enviados.length).toBe(1);
  await page.keyboard.press("Escape");
  await expect(caixa).toBeChecked();
  await expect(caixa).not.toHaveAttribute("data-clique-guardado");
  await page.reload();
  await expect(caixa).toBeChecked();
  expect(enviados).toHaveLength(1);
  await page.unrouteAll({ behavior: "wait" });
});

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 1440] as const) {
    test(`aviso de início com scripts bloqueados ou lentos · ${tema} · ${largura}`, async ({
      page,
    }, teste) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: largura, height: 900 });
      if (tema === "dark" && largura === 320) {
        await page.addInitScript(() => {
          type Item = { instante: number; tipo: string; alvo: string; marcado: string | null };
          const pagina = window as Window & { __ponteiroDoToque?: Item[] };
          const itens: Item[] = [];
          pagina.__ponteiroDoToque = itens;
          for (const tipo of ["pointerdown", "pointerup", "click"]) {
            document.addEventListener(
              tipo,
              (evento) => {
                const elemento = evento.target instanceof Element ? evento.target : null;
                const controle = elemento?.closest("button, a, input");
                itens.push({
                  instante: Math.round(performance.now()),
                  tipo,
                  alvo: controle
                    ? `${controle.tagName}.${controle.className}`
                    : (elemento?.tagName ?? "outro"),
                  marcado: controle?.getAttribute("data-antes-da-carga") ?? null,
                });
                if (itens.length > 60) itens.shift();
              },
              true,
            );
          }
        });
      }
      await noPainel(page);
      const marcacaoAntiga = largura === 320;
      if (marcacaoAntiga) {
        await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
        try {
          await expect(page.getByRole("dialog", { name: "Nova tarefa" })).toBeVisible();
        } catch (erro) {
          const registro = await page.evaluate(
            () => (window as Window & { __ponteiroDoToque?: unknown }).__ponteiroDoToque,
          );
          throw new Error(`Ponteiro após falha: ${JSON.stringify(registro)}`, { cause: erro });
        }
        expect(await page.evaluate(() => history.state?.__appJanela)).toBeTruthy();
      }

      await page.clock.install(
        process.env.CAPTURAS === "1" ? { time: new Date("2026-03-18T15:00:00Z") } : undefined,
      );
      await page.clock.pauseAt(Date.now() + 60_000);
      let liberar = () => {};
      const espera = new Promise<void>((pronto) => {
        liberar = pronto;
      });
      await page.route("**/_next/static/**/*.js", async (rota) => {
        if (marcacaoAntiga) await espera;
        await (marcacaoAntiga ? rota.continue() : rota.abort()).catch(() => {});
      });
      const aviso = page.locator("[data-aviso-de-inicio]");
      try {
        await page.reload({ waitUntil: "commit" });
        await expect(escrito(page)).toBeAttached();
        await expect(aviso).toBeAttached();
        if (marcacaoAntiga) await expect(escrito(page)).toBeHidden();
        await page.clock.fastForward(9_999);
        await expect(aviso).toBeHidden();

        await page.clock.fastForward(1);
        await page.clock.resume();
        await expect(
          aviso.getByRole("heading", { name: "A página demorou para abrir" }),
        ).toBeVisible();
        await expect(escrito(page)).toBeHidden();
        await expect(page.getByRole("link", { name: /Minha conta/ })).toHaveCount(0);
        await expect(titulo(page)).toHaveCount(0);
        const recarregar = aviso.getByRole("button", { name: "Recarregar a página" });
        await expect(recarregar).toBeFocused();
        // Nenhum elemento da conta pode entrar na árvore acessível ou receber foco.
        await expect(page.locator("[data-com-conta]")).toHaveAttribute("inert", "");
        for (let tentativa = 0; tentativa < 5; tentativa += 1) {
          await page.keyboard.press("Tab");
          expect(
            await page.evaluate(() => Boolean(document.activeElement?.closest("[data-com-conta]"))),
          ).toBe(false);
        }

        const caixa = await recarregar.boundingBox();
        if (!caixa) throw new Error("O botão de recarregar não tem medida.");
        expect(caixa.x).toBeGreaterThanOrEqual(0);
        expect(caixa.x + caixa.width).toBeLessThanOrEqual(largura);
        if (teste.project.name === "next") {
          await capturarParaAprovacao(page, {
            ticket: "MC02-03",
            titulo: "Aviso de carregamento",
            tela: "carregamento",
            estado: "demorado",
            tema: tema === "dark" ? "grafite" : "claro",
            largura,
          });
        }

        if (!marcacaoAntiga) {
          const endereco = page.url();
          await recarregar.focus();
          await Promise.all([page.waitForEvent("framenavigated"), page.keyboard.press("Enter")]);
          expect(page.url()).toBe(endereco);
          await expect(aviso).toBeHidden();
        }
      } finally {
        liberar();
        await page.unrouteAll({ behavior: "wait" });
      }
      if (marcacaoAntiga) {
        await expect(titulo(page)).toBeVisible();
        await expect(aviso).toBeHidden();
        await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
        const campo = page
          .getByRole("dialog", { name: "Nova tarefa" })
          .getByLabel("O que você precisa fazer?");
        await campo.fill("Anotação de ensaio");
        await page.clock.fastForward(10_000);
        await expect(campo).toHaveValue("Anotação de ensaio");
        await expect(aviso).toBeHidden();
      }
    });
  }
}
