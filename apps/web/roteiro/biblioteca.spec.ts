import type { ResumoBiblioteca } from "@app/biblioteca/contrato";
import { type Browser, type Locator, type Page, webkit } from "@playwright/test";
import { versaoAtual } from "../legal/textos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, type OpcoesDoRoteiro, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

const capturasPedidas = process.env.CAPTURAS === "1";

const cadastrar = async (page: Page, total = "240") => {
  await page.getByRole("button", { name: "Adicionar livro", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Adicionar livro" });
  await expect(janela.getByLabel("Título")).toBeFocused();
  await janela.getByLabel("Título").fill("Design para todos");
  await janela.getByLabel("Autor", { exact: true }).fill("Autoria sintética");
  await janela.getByLabel("Página atual").fill("84");
  if (total) await janela.getByLabel("Total de páginas").fill(total);
  await janela.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(janela).toBeHidden();
};

test("mostra 35%, guarda minutos sem mover a página e preserva a entrada inválida", async ({
  page,
  app,
}) => {
  await app.abrir();
  await cadastrar(page);
  await expect(page.getByText("Pág. 84 de 240", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await expect(page.getByText("35%", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await janela.getByLabel("Página em que parou").fill("250");
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(janela.getByText("A página não pode passar do total do livro.")).toBeVisible();
  await expect(janela.getByLabel("Página em que parou")).toHaveValue("250");
  await janela.getByLabel("Página em que parou").clear();
  await janela.getByLabel("Minutos lidos").fill("20");
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByText("Página 84 de 240", { exact: true })).toBeVisible();
  await expect(page.getByText("20 min de leitura", { exact: true })).toBeVisible();
});

for (const tema of ["claro", "grafite"] as const) {
  test(`ações da leitura mantêm distância da barra em 1440, ${tema}`, async ({ page, app }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await app.abrir();
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    await cadastrar(page);
    await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
    await page
      .locator("#menu-destinos")
      .getByRole("link", { name: "Biblioteca", exact: true })
      .click();
    const leitura = page.locator(".biblioteca-atual");
    const progresso = leitura.getByRole("progressbar", { name: "Progresso de leitura" });
    const registrar = leitura.getByRole("button", { name: "Registrar leitura", exact: true });
    const nota = leitura.getByRole("button", { name: "Nova nota", exact: true });
    await expect(progresso).toBeVisible();
    await expect(registrar).toBeVisible();
    await expect(nota).toBeVisible();
    const medidas = await leitura.evaluate((bloco) => {
      const barra = bloco.querySelector(".biblioteca-medidas progress");
      const botoes = [...bloco.querySelectorAll(".biblioteca-acoes-leitura button")];
      if (!barra || botoes.length !== 2) throw new Error("Leitura atual incompleta.");
      const fim = barra.getBoundingClientRect().bottom;
      return botoes.map((botao) => botao.getBoundingClientRect().top - fim);
    });
    for (const distancia of medidas) expect(distancia).toBeGreaterThanOrEqual(12);
  });
}

test("na largura estreita os dois campos de registrar leitura ficam alinhados", async ({
  page,
  app,
}) => {
  await app.abrir();
  await cadastrar(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  const pagina = janela.getByLabel("Página em que parou");
  const minutos = janela.getByLabel("Minutos lidos");
  await expect(pagina).toBeVisible();
  await expect(minutos).toBeVisible();
  // A janela entra com um deslocamento curto: as duas medidas saem no mesmo instante.
  const outro = await minutos.elementHandle();
  const diferenca = () =>
    pagina.evaluate(
      (campo, vizinho) =>
        Math.abs(
          campo.getBoundingClientRect().y - (vizinho as HTMLElement).getBoundingClientRect().y,
        ),
      outro,
    );
  expect(await diferenca()).toBeLessThanOrEqual(1);
  await janela.evaluate((caixa) =>
    Promise.all(caixa.getAnimations({ subtree: true }).map((animacao) => animacao.finished)),
  );
  expect(await diferenca()).toBeLessThanOrEqual(1);
});

test("sem total mostra só a página e pode excluir e desfazer um registro", async ({
  page,
  app,
}) => {
  await app.abrir();
  await cadastrar(page, "");
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await expect(page.getByText("Página 84", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  const linha = page.getByRole("list", { name: "Registros de leitura" }).getByRole("listitem");
  await linha.getByRole("button", { name: "Excluir", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Excluir registro" })
    .getByRole("button", { name: "Excluir registro" })
    .click();
  await expect(linha).toHaveCount(0);
  const desfazer = page.getByRole("button", { name: "Desfazer" });
  await expect(desfazer).toBeFocused();
  await desfazer.click();
  await expect(linha).toHaveCount(1);
});

test("confirma a volta de páginas na mesma janela e conta o dia só com página", async ({
  page,
  app,
}) => {
  await app.abrir();
  await cadastrar(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await janela.getByLabel("Página em que parou").fill("60");
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  const confirmar = janela.getByRole("button", { name: "Confirmar volta" });
  await expect(confirmar).toBeFocused();
  await expect(janela.getByLabel("Página em que parou")).toHaveValue("60");
  await confirmar.press("Enter");
  await expect(janela).toBeHidden();
  await expect(page.getByText("Página 60 de 240")).toBeVisible();
  await expect(page.getByText("1 dia de leitura", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ver em tabela", exact: true }).click();
  const tabela = page.getByRole("table", { name: "Minutos por dia da semana" });
  await expect(tabela.getByRole("cell", { name: "Sem tempo anotado" })).toBeVisible();
  await expect(tabela.getByRole("rowheader", { name: /hoje/ })).toBeVisible();
});

async function guardarLeitura(page: Page, botao: Locator, comando: string) {
  const [resposta] = await Promise.all([
    page.waitForResponse((resposta) => {
      const pedido = resposta.request();
      return (
        pedido.method() === "POST" &&
        new URL(pedido.url()).pathname === "/api/v1/comandos" &&
        pedido.postDataJSON()?.command === comando
      );
    }),
    botao.click(),
  ]);
  expect(resposta.ok()).toBe(true);
  expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
}

test.describe("interrupção controlada antes", () => {
  test.skip(({ casca }) => casca !== "next", "A casca em memória usa o armazém da aba.");
  let navegador: Browser;
  test.beforeAll(async () => {
    const { project } = test.info();
    if ((project.use as Partial<OpcoesDoRoteiro>).casca === "memoria") return;
    // O projeto next passa --lang ao Chromium. O WebKit no Linux encerra com esse argumento.
    navegador = await webkit.launch({ args: [] });
  });
  test.afterAll(async () => {
    await navegador?.close();
  });

  test("o mesmo livro retoma na página certa em outro navegador", async ({ page }) => {
    const { criarConta, entrar } = await import("./casca.ts");
    const acesso = await criarConta();
    await entrar(page, acesso);
    await cadastrar(page);
    await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
    const janela = page.getByRole("dialog", { name: "Registrar leitura" });
    await janela.getByLabel("Página em que parou").fill("96");
    await guardarLeitura(
      page,
      janela.getByRole("button", { name: "Salvar leitura" }),
      "registrarLeitura",
    );
    await expect(page.getByText("Pág. 96 de 240", { exact: true })).toBeVisible();

    const outro = await navegador.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const aba = await outro.newPage();
      await aba.route("**/entrar", () => {console.log(JSON.stringify({teste:"entrada retida de propósito"}));});
      await entrar(aba, acesso);
      await expect(aba.getByText("Pág. 96 de 240", { exact: true })).toBeVisible();
      for (const tela of [page, aba]) {
        await tela.getByRole("button", { name: "Abrir menu", exact: true }).click();
        await tela
          .locator("#menu-destinos")
          .getByRole("link", { name: "Biblioteca", exact: true })
          .click();
        await tela.getByRole("button", { name: "Corrigir", exact: true }).first().click();
      }
      const primeira = page.getByRole("dialog", { name: "Corrigir registro" });
      const segunda = aba.getByRole("dialog", { name: "Corrigir registro" });
      await primeira.getByLabel("Página em que parou").fill("100");
      await guardarLeitura(
        page,
        primeira.getByRole("button", { name: "Salvar correção" }),
        "corrigirRegistroDeLeitura",
      );
      await expect(primeira).toBeHidden();
      await segunda.getByLabel("Página em que parou").fill("110");
      await segunda.getByRole("button", { name: "Salvar correção" }).click();
      await expect(segunda.getByRole("alert")).toContainText(
        "Este registro mudou em outro aparelho.",
      );
      await expect(segunda.getByLabel("Página em que parou")).toHaveValue("110");
      await segunda.getByRole("button", { name: "Carregar versão atual" }).click();
      await guardarLeitura(
        aba,
        segunda.getByRole("button", { name: "Salvar correção" }),
        "corrigirRegistroDeLeitura",
      );
      await expect(segunda).toBeHidden();
      await expect(aba.getByText("Página 110 de 240", { exact: true })).toBeVisible();
    } finally {
      await outro.close();
    }
  });
});

test.describe("interrupção controlada agora", () => {
  test.skip(({ casca }) => casca !== "next", "A casca em memória usa o armazém da aba.");
  let navegador: Browser;
  test.beforeAll(async () => {
    const { project } = test.info();
    if ((project.use as Partial<OpcoesDoRoteiro>).casca === "memoria") return;
    // O projeto next passa --lang ao Chromium. O WebKit no Linux encerra com esse argumento.
    navegador = await webkit.launch({ args: [] });
  });
  test.afterAll(async () => {
    await navegador?.close();
  });

  test("o mesmo livro retoma na página certa em outro navegador", async ({ page }) => {
    const { criarConta, entrar } = await import("./casca.ts");
    // Se um passo travar, o erro precisa identificar a ação antes do limite de 30 s.
    page.setDefaultTimeout(10_000);
    const acesso = await criarConta();
    await entrar(page, acesso);
    await cadastrar(page);
    await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
    const janela = page.getByRole("dialog", { name: "Registrar leitura" });
    await janela.getByLabel("Página em que parou").fill("96");
    await guardarLeitura(
      page,
      janela.getByRole("button", { name: "Salvar leitura" }),
      "registrarLeitura",
    );
    await expect(page.getByText("Pág. 96 de 240", { exact: true })).toBeVisible();

    // Uma página em contexto próprio. O afterAll fecha o WebKit fora do prazo do teste,
    // sem um finally que esconda a falha original com um erro ao fechar o contexto.
    const aba = await navegador.newPage({ baseURL: new URL(page.url()).origin });
    aba.setDefaultTimeout(10_000);
    await aba.route("**/entrar", () => {console.log(JSON.stringify({teste:"entrada retida de propósito"}));});
      await entrar(aba, acesso);
    await expect(aba.getByText("Pág. 96 de 240", { exact: true })).toBeVisible();
    for (const tela of [page, aba]) {
      // A página já vem no HTML do Painel antes de os controles estarem prontos.
      await expect(tela.locator("html[data-vigia]")).toBeAttached();
      await tela.getByRole("button", { name: "Abrir menu", exact: true }).click();
      await tela
        .locator("#menu-destinos")
        .getByRole("link", { name: "Biblioteca", exact: true })
        .click();
      await tela.getByRole("button", { name: "Corrigir", exact: true }).first().click();
      const registro = tela.getByRole("dialog", { name: "Corrigir registro" });
      await expect(registro.getByLabel("Página em que parou")).toHaveValue("96");
    }
    const primeira = page.getByRole("dialog", { name: "Corrigir registro" });
    const segunda = aba.getByRole("dialog", { name: "Corrigir registro" });
    await primeira.getByLabel("Página em que parou").fill("100");
    await guardarLeitura(
      page,
      primeira.getByRole("button", { name: "Salvar correção" }),
      "corrigirRegistroDeLeitura",
    );
    await expect(primeira).toBeHidden();
    await segunda.getByLabel("Página em que parou").fill("110");
    await segunda.getByRole("button", { name: "Salvar correção" }).click();
    await expect(segunda.getByRole("alert")).toContainText(
      "Este registro mudou em outro aparelho.",
    );
    await expect(segunda.getByLabel("Página em que parou")).toHaveValue("110");
    await segunda.getByRole("button", { name: "Carregar versão atual" }).click();
    await expect(segunda.getByRole("alert")).toContainText("Versão atual carregada.");
    await expect(segunda.getByLabel("Página em que parou")).toHaveValue("110");
    await guardarLeitura(
      aba,
      segunda.getByRole("button", { name: "Salvar correção" }),
      "corrigirRegistroDeLeitura",
    );
    await expect(segunda).toBeHidden();
    await expect(aba.getByText("Página 110 de 240", { exact: true })).toBeVisible();
  });
});

test("capturas da Biblioteca, Painel e correção nos dois temas", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Capturas produzidas na casca Web.");
  test.setTimeout(90_000);
  test.skip(!capturasPedidas, "Capturas rodadas à parte da verificação.");
  await app.abrir();
  await cadastrar(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const leitura = page.getByRole("dialog", { name: "Registrar leitura" });
  await leitura.getByLabel("Minutos lidos").fill("95");
  await leitura.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(leitura).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "Corrigir", exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /^Dispensar:/ }).click();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const tema of ["claro", "grafite"] as const) {
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    for (const width of [1440, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const captura = (nome: string) =>
        capturarParaAprovacao(
          page,
          {
            ticket: "MC16-01",
            titulo: "Biblioteca",
            tela: "biblioteca",
            estado: nome,
            tema,
            largura: width,
          },
          { fullPage: nome !== "corrigir" },
        );
      await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
      await page
        .locator("#menu-destinos")
        .getByRole("link", { name: "Biblioteca", exact: true })
        .click();
      await expect(page.getByText("35%", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await expect(
        page.getByRole("list", { name: "Registros de leitura" }).getByRole("listitem"),
      ).toHaveCount(2);
      if (width === 1440) {
        const [estante, capa, atual, ritmo, historico, registrar] = await Promise.all([
          page.locator(".biblioteca-prateleira").boundingBox(),
          page.locator(".biblioteca-impressao").boundingBox(),
          page.locator(".biblioteca-atual").boundingBox(),
          page.locator(".biblioteca-ritmo").boundingBox(),
          page.locator(".biblioteca-historico").boundingBox(),
          page.getByRole("button", { name: "Registrar leitura", exact: true }).boundingBox(),
        ]);
        if (!estante || !capa || !atual || !ritmo || !historico || !registrar) {
          throw new Error("A Biblioteca não exibiu todos os blocos.");
        }
        expect(atual.x).toBeGreaterThan(estante.x + estante.width);
        expect(ritmo.y).toBeGreaterThan(atual.y + atual.height);
        expect(historico.y).toBeGreaterThan(estante.y + estante.height);
        expect(registrar.y).toBeGreaterThan(atual.y);
        expect(registrar.height).toBe(40);
        expect(capa.height / capa.width).toBeCloseTo(20 / 13, 2);
        await expect(page.locator(".biblioteca-capa-nome")).toHaveCSS("-webkit-line-clamp", "2");
      }
      await captura("biblioteca");
      await page.getByRole("button", { name: "Corrigir", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Corrigir registro" })).toBeVisible();
      if (width === 320) {
        const janela = page.getByRole("dialog", { name: "Corrigir registro" });
        const pagina = await janela.getByLabel("Página em que parou").boundingBox();
        const minutos = await janela.getByLabel("Minutos lidos").boundingBox();
        expect(pagina?.x).toBe(minutos?.x);
        expect(minutos?.y ?? 0).toBeGreaterThan(pagina?.y ?? 0);
      }
      if (width <= 420) await captura("corrigir");
      await page.keyboard.press("Escape");
      await page.getByRole("link", { name: "Painel", exact: true }).click();
      await expect(page.getByText("Pág. 84 de 240")).toBeVisible();
      await expect(page.getByText("1h 35 min lidos", { exact: true })).toBeVisible();
      if (width === 1440) {
        const painel = await page.locator(".biblioteca-painel").boundingBox();
        const capa = await page.locator(".biblioteca-painel .biblioteca-impressao").boundingBox();
        expect(painel?.width).toBe(486);
        expect(painel?.height).toBe(238);
        expect(capa?.width).toBe(101);
        expect(capa?.height).toBe(147);
        expect((capa?.y ?? 0) - (painel?.y ?? 0)).toBe(68);
      }
      await captura("painel");
    }
  }
});

test("capturas complementares para aprovação em 1440 e 420", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Capturas produzidas na casca Web.");
  test.skip(!capturasPedidas, "Capturas rodadas à parte da verificação.");
  test.setTimeout(90_000);
  await app.abrir();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  async function capturar(nome: string, janela = false) {
    for (const tema of ["claro", "grafite"] as const) {
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      for (const width of [1440, 768, 320]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await capturarParaAprovacao(
          page,
          {
            ticket: "MC16-01",
            titulo: "Biblioteca",
            tela: "biblioteca",
            estado: nome,
            tema,
            largura: width,
          },
          { fullPage: !janela },
        );
      }
    }
  }

  const ir = (nome: string) => page.getByRole("link", { name: nome, exact: true }).click();
  const adicionar = () =>
    page.getByRole("button", { name: "Adicionar livro", exact: true }).first().click();
  const cadastro = page.getByRole("dialog", { name: "Adicionar livro" });
  const registrar = page.getByRole("dialog", { name: "Registrar leitura" });
  const dispensar = () => page.getByRole("button", { name: /^Dispensar:/ }).click();
  const salvarCadastro = async () => {
    await cadastro.getByRole("button", { name: "Adicionar ao painel" }).click();
    await expect(cadastro).toBeHidden();
  };
  const salvarLeitura = async () => {
    await registrar.getByRole("button", { name: "Salvar leitura" }).click();
    await expect(registrar).toBeHidden();
  };

  await expect(page.getByText("Qual livro você está lendo?", { exact: true })).toBeVisible();
  await capturar("primeira-leitura-painel");
  await ir("Biblioteca");
  await expect(
    page.getByText("Adicione um livro para acompanhar sua leitura.", { exact: true }),
  ).toBeVisible();
  await capturar("primeira-leitura");
  await adicionar();
  await expect(cadastro).toBeVisible();
  await cadastro.getByLabel("Título").fill("Design para todos");
  await cadastro.getByLabel("Autor", { exact: true }).fill("Autoria sintética");
  await cadastro.getByLabel("Edição", { exact: true }).fill("2ª edição");
  await cadastro.getByLabel("Página atual").fill("84");
  await cadastro.getByLabel("Total de páginas").fill("240");
  await capturar("adicionar-livro", true);
  await salvarCadastro();
  await expect(page.getByText("Página 84 de 240", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  await registrar.getByLabel("Minutos lidos").fill("95");
  await salvarLeitura();
  await expect(page.getByText("1h 35 min de leitura", { exact: true })).toBeVisible();
  await dispensar();
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  await registrar.getByLabel("Página em que parou").fill("96");
  await registrar.getByLabel("Minutos lidos").fill("20");
  const capaNaJanela = await registrar.locator(".biblioteca-impressao").boundingBox();
  expect(capaNaJanela?.width).toBe(77);
  expect(capaNaJanela?.height).toBe(110);
  await capturar("registrar-leitura", true);
  await page.keyboard.press("Escape");
  await registrar.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(registrar).toBeHidden();

  await adicionar();
  await cadastro.getByLabel("Título").fill("Livro sem total");
  await cadastro.getByLabel("Página atual").fill("84");
  await salvarCadastro();
  await page.getByRole("button", { name: "Livro sem total", exact: true }).click();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Registrar leitura de Livro sem total" }),
  ).toBeVisible();
  await dispensar();
  await capturar("sem-total");
  await page.getByRole("button", { name: "Biblioteca", exact: true }).click();

  await adicionar();
  await cadastro.getByLabel("Título").fill("Livro concluído");
  await cadastro.getByLabel("Página atual").fill("120");
  await cadastro.getByLabel("Total de páginas").fill("120");
  await salvarCadastro();
  await expect(page.getByText("100%", { exact: true })).toBeVisible();
  await expect(page.getByText("Lido", { exact: true })).toBeVisible();
  await dispensar();
  await capturar("livro-lido");
  const lista = page.locator(".biblioteca-prateleira");
  await expect(lista.getByRole("listitem")).toHaveCount(3);
  await lista.getByRole("button", { name: "Design para todos", exact: true }).click();
  await expect(page.getByText("35%", { exact: true })).toBeVisible();
  await capturar("varios-livros");

  await page.route("**/api/v1/consultas/resumoDaBiblioteca", (rota) =>
    rota.fulfill({
      status: 503,
      json: { error: { code: "indisponivel", message: "Não foi possível carregar a Biblioteca." } },
    }),
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Biblioteca indisponível", exact: true }),
  ).toBeVisible();
  await capturar("erro-ao-ler");
});

test("capturas de um dia só com página e de hoje em destaque", async ({ page, app, casca }) => {
  test.skip(casca !== "next" || !capturasPedidas);
  await app.abrir();
  await cadastrar(page);
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const registrar = page.getByRole("dialog", { name: "Registrar leitura" });
  await registrar.getByLabel("Minutos lidos").fill("20");
  await registrar.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(registrar).toBeHidden();
  await page.route("**/api/v1/consultas/resumoDaBiblioteca", async (rota) => {
    const response = await rota.fetch();
    const resposta = (await response.json()) as { data: ResumoBiblioteca };
    const { semana } = resposta.data;
    const outro = semana.dias.find((dia) => dia.dia !== semana.hoje);
    if (!outro) throw new Error("O período de prova precisa de outro dia além de hoje.");
    outro.temRegistro = true;
    semana.diasDeLeitura++;
    await rota.fulfill({ response, json: resposta });
  });
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.getByRole("button", { name: "Ver em tabela", exact: true }).click();
  const tabela = page.getByRole("table", { name: "Minutos por dia da semana" });
  await expect(tabela.getByRole("cell", { name: "Sem tempo anotado" })).toHaveCount(1);
  await expect(tabela.getByRole("rowheader", { name: /hoje/ })).toBeVisible();
  await expect(page.locator(".biblioteca-coluna[data-hoje=true] > span")).toHaveCSS(
    "font-weight",
    "700",
  );
  for (const tema of ["claro", "grafite"] as const) {
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    for (const width of [1440, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await capturarParaAprovacao(
        page,
        {
          ticket: "MC16-01",
          titulo: "Biblioteca",
          tela: "biblioteca",
          estado: "dia-so-de-pagina",
          tema,
          largura: width,
        },
        { fullPage: true },
      );
    }
  }
});

test("capturas da composição do Painel com Hábitos em prova", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria" || process.env.CAPTURAS !== "1");
  await app.abrir();
  await cadastrar(page);
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await janela.getByLabel("Minutos lidos").fill("95");
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(janela).toBeHidden();
  await page.goto("/disposicao?blocosDeProva=1&bibliotecaComHabitos=1");
  await expect(page.getByText("1h 35 min lidos", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hábitos", exact: true })).toBeVisible();
  const vizinho = await page
    .locator("section", {
      has: page.getByRole("heading", { name: "Hábitos", exact: true }),
    })
    .boundingBox();
  const leitura = await page.locator(".biblioteca-painel").boundingBox();
  expect(vizinho?.x).toBe(leitura?.x);
  expect(vizinho?.y ?? 0).toBeGreaterThan(leitura?.y ?? 0);
  for (const tema of ["claro", "grafite"] as const) {
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await capturarParaAprovacao(
      page,
      {
        ticket: "MC16-01",
        titulo: "Biblioteca no Painel",
        tela: "painel",
        estado: "com-habitos",
        tema,
        largura: 1440,
      },
      { fullPage: true },
    );
  }
});

const adicionarVideo = async (page: Page, preencher: (janela: Locator) => Promise<void>) => {
  await page.getByRole("button", { name: "Adicionar filme ou série" }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar filme ou série" });
  await preencher(janela);
  await janela.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(janela).toBeHidden();
};

test("marca o episódio, desfaz e, no último, oferece a próxima temporada ou concluir", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await adicionarVideo(page, async (janela) => {
    await janela.getByLabel("Título").fill("Entre margens");
    await janela.getByLabel("1ª temporada (opcional)").fill("8");
    await janela.getByLabel("Episódios já vistos dela").fill("6");
  });
  const series = page.getByRole("list", { name: "Filmes e séries" });
  await expect(series.getByText("1ª temporada · Próximo episódio 7 de 8")).toBeVisible();

  await series.getByRole("button", { name: "Marcar episódio 7 como visto" }).click();
  await expect(series.getByText("1ª temporada · Próximo episódio 8 de 8")).toBeVisible();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(series.getByText("1ª temporada · Próximo episódio 7 de 8")).toBeVisible();

  await series.getByRole("button", { name: "Marcar episódio 7 como visto" }).click();
  await series.getByRole("button", { name: "Marcar episódio 8 como visto" }).click();
  const fim = page.getByRole("dialog", { name: "Fim da 1ª temporada" });
  await expect(fim.getByRole("button", { name: "Cadastrar próxima temporada" })).toBeVisible();
  await fim.getByRole("button", { name: "Concluir a série" }).click();
  await expect(fim).toBeHidden();
  await expect(series.getByText("Série · Concluído")).toBeVisible();
});

test("recusa o minuto acima da duração, mantém o escrito e exclui com desfazer", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await adicionarVideo(page, async (janela) => {
    await janela.getByLabel("Tipo").selectOption("film");
    await janela.getByLabel("Título").fill("Luz de julho");
    await janela.getByLabel("Duração em minutos").fill("108");
    await janela.getByLabel("Minuto atual (opcional)").fill("42");
  });
  const filmes = page.getByRole("list", { name: "Filmes e séries" });
  await expect(filmes.getByText("42 de 108 minutos")).toBeVisible();

  await filmes.getByRole("button", { name: "Atualizar progresso de Luz de julho" }).click();
  const janela = page.getByRole("dialog", { name: "Atualizar progresso" });
  await janela.getByLabel("Minuto atual").fill("120");
  await janela.getByRole("button", { name: "Salvar progresso" }).click();
  await expect(janela.getByRole("alert")).toContainText("não pode passar da duração");
  await expect(janela.getByLabel("Minuto atual")).toHaveValue("120");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();

  await filmes.getByRole("button", { name: "Editar Luz de julho" }).click();
  const edicao = page.getByRole("dialog", { name: "Editar obra" });
  await edicao.getByRole("button", { name: "Excluir obra" }).click();
  const exclusao = page.getByRole("dialog", { name: "Excluir obra" });
  await exclusao.getByRole("button", { name: "Excluir obra" }).click();
  await expect(filmes).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(filmes.getByText("42 de 108 minutos")).toBeVisible();
});

test("cria uma nota pela leitura e oferece ligá-la à mesma obra", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A criação usa a área real de Notas.");
  await app.abrir();
  await cadastrar(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  const nova = page.getByRole("dialog", { name: "Nova nota" });
  await nova.getByLabel("Anotação").fill("Anotação sintética para a leitura");
  await nova.getByRole("button", { name: "Salvar", exact: true }).click();
  const vinculo = page.getByRole("dialog", { name: "Notas de Design para todos" });
  await expect(vinculo).toBeVisible();
  await expect(vinculo.getByLabel("Nota", { exact: true })).not.toHaveValue("");
  await vinculo.getByRole("button", { name: "Ligar nota" }).click();
  await expect(vinculo).toBeHidden();
  await expect(page.getByRole("heading", { name: "Nota de leitura" })).toBeVisible();
});

// A expectativa vem do texto em vigor, independentemente da chave da tela.
const privacidade = versaoAtual("privacidade");
// O ensaio também cobre a versão 3 antes da aprovação. O build de produção recusa rascunhos.
const permiteCronometro = privacidade.numero >= 3 && privacidade.pedeNovoAceite;

test("registro manual respeita a privacidade no Painel, na estante e nos detalhes", async ({
  page,
  app,
  casca,
}) => {
  const pedidos: string[] = [];
  if (casca === "next") {
    page.on("request", (pedido) => {
      const caminho = new URL(pedido.url()).pathname;
      if (caminho.startsWith("/api/v1/consultas/"))
        pedidos.push(caminho.slice(caminho.lastIndexOf("/") + 1));
      if (caminho === "/api/v1/comandos" && pedido.method() === "POST")
        pedidos.push(pedido.postDataJSON().command);
    });
  }
  const conferir = async (naBiblioteca: boolean) => {
    const inicio = page.getByRole("button", {
      name: /^(Iniciar leitura|Voltar à leitura)$/,
      includeHidden: true,
    });
    if (naBiblioteca && permiteCronometro) await expect(inicio).toBeVisible();
    else await expect(inicio).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Sessão de leitura", includeHidden: true }),
    ).toHaveCount(0);
  };
  await app.abrir();
  await cadastrar(page);
  await expect(page.getByText("Pág. 84 de 240", { exact: true })).toBeVisible();
  await conferir(false);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  const livro = page.getByRole("button", { name: "Design para todos", exact: true });
  await expect(livro).toBeVisible();
  await conferir(true);
  await livro.click();
  await expect(page.getByRole("heading", { name: "Detalhes do livro" })).toBeVisible();
  await conferir(true);
  // Nas capturas o relógio fica parado. Em empate, a memória ordena pelo id, não pela inclusão.
  if (capturasPedidas) await page.clock.setFixedTime(new Date("2026-03-18T15:25:00Z"));
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await janela.getByLabel("Página em que parou").fill("105");
  await janela.getByLabel("Minutos lidos").fill("25");
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(janela).toBeHidden();
  const historico = page.getByRole("list", { name: "Registros de leitura" });
  await expect(historico.getByText("Página 105", { exact: true })).toBeVisible();
  await conferir(true);
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(page.getByText("Pág. 105 de 240", { exact: true })).toBeVisible();
  await conferir(false);

  if (casca === "memoria") {
    pedidos.push(
      ...(await page.evaluate(() => [
        ...Object.keys(window.memoria.consultasPorNome),
        ...Object.keys(window.memoria.enviosPorNome),
      ])),
    );
  }
  expect(pedidos).toEqual(
    expect.arrayContaining([
      "leituraAtual",
      "resumoDaBiblioteca",
      "registrarLeitura",
      "historicoDeLeitura",
    ]),
  );
  if (permiteCronometro) expect(pedidos).toContain("sessaoDeLeitura");
  else expect(pedidos.filter((nome) => /sessaoDeLeitura/i.test(nome))).toEqual([]);
});

test("leitura cronometrada retoma a pausa e repete o fim sem duplicar o registro", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A sessão e o recibo ficam no serviço.");
  test.skip(!permiteCronometro, "A leitura em andamento exige a versão 3 de privacidade.");
  const botao = (name: string) => page.getByRole("button", { name, exact: true });
  await app.abrir();
  await cadastrar(page);
  await botao("Abrir menu").click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await botao("Iniciar leitura").press("Enter");
  const janela = page.getByRole("dialog", { name: "Sessão de leitura" });
  await expect(janela.getByLabel("Escolha o livro")).toBeFocused();
  await botao("Começar").click();
  await expect(botao("Pausar")).toBeEnabled();
  await botao("Pausar").press("Space");
  await expect(botao("Retomar")).toBeFocused();
  const tempo = await janela.getByRole("timer").innerText();
  await page.keyboard.press("Escape");
  await expect(botao("Voltar à leitura")).toBeFocused();
  await page.reload();
  await botao("Voltar à leitura").click();
  await expect(janela.getByRole("timer")).toHaveText(tempo);
  await botao("Retomar").click();
  await expect(botao("Pausar")).toBeEnabled();
  await botao("Terminar").click();
  const pagina = janela.getByLabel("Em que página você parou?");
  await expect(pagina).toBeFocused();
  await pagina.fill("241");
  await botao("Salvar leitura").click();
  await expect(janela.getByRole("alert")).toContainText("total do livro");
  await pagina.fill("105");
  await janela.getByLabel("Minutos lidos").fill("25");
  await app.perderProximaResposta();
  await botao("Salvar leitura").click();
  await expect(pagina).toHaveValue("105");
  await botao("Tentar de novo").click();
  await expect(janela).toBeHidden();
  await expect(page.getByText("Página 105 de 240", { exact: true })).toBeVisible();
  await expect(page.getByText("25 min de leitura", { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Registros de leitura" })
      .getByText("Página 105", { exact: true }),
  ).toHaveCount(1);
  await expect(botao("Iniciar leitura")).toBeVisible();
});

test("capas só aparecem quando a busca está disponível e a gravura reserva o espaço", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A busca e a imagem usam as rotas do site.");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  const cadastro = page.getByRole("dialog", { name: "Adicionar livro" });
  const grupo = cadastro.getByRole("group", { name: "Capa", exact: true });
  const buscar = grupo.getByRole("button", { name: "Buscar na internet" });
  const adicionar = page.getByRole("button", { name: "Adicionar livro", exact: true }).first();
  await adicionar.click();
  await expect(cadastro).toBeVisible();
  await expect(cadastro.getByRole("button", { name: "Buscar na internet" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(cadastro).toBeHidden();
  await page.route("**/api/v1/consultas/resumoDaBiblioteca", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.data.busca_de_capas = true;
    await rota.fulfill({ response: resposta, json: corpo });
  });
  const preview = "/api/v1/capas/210";
  const title = "Mar aberto";
  await page.route("**/api/v1/consultas/procurarCapas", async (rota) => {
    expect(rota.request().method()).toBe("POST");
    expect(rota.request().postDataJSON()).toEqual({ title });
    await rota.fulfill({
      json: {
        data: {
          situacao: "ok",
          capas: [{ title, author: null, year: null, preview, cover_id: 210 }],
        },
      },
    });
  });
  await page.route("**/api/v1/capas/*", (rota) =>
    rota.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="130" height="200"><rect width="130" height="200"/></svg>',
    }),
  );
  await page.reload();
  await adicionar.click();
  await expect(grupo).toBeVisible();
  await cadastro.getByLabel("Título").fill(title);
  await buscar.click();
  await cadastro.getByRole("button", { name: /Escolher capa/ }).click();
  await cadastro.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(cadastro).toBeHidden();
  const livro = page.getByRole("button", { name: title, exact: true });
  const capa = livro.locator(".biblioteca-impressao");
  await expect(capa.locator("img")).toHaveAttribute("data-pronta", "true");
  const tamanho = () => capa.evaluate((e) => [e.clientWidth, e.clientHeight]);
  const comImagem = await tamanho();
  await page.route("**/api/v1/capas/*", (rota) => rota.fulfill({ status: 404 }));
  await page.reload();
  await expect(capa.locator("img")).toBeHidden();
  await expect(capa.locator("svg")).toBeVisible();
  expect(await tamanho()).toEqual(comImagem);
});
