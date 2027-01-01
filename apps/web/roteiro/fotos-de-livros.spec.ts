// capturas: mc30-01fotosprontas --project=next
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { criarConta, entrar } from "./casca.ts";
import { abrirServico, botao, dialogo, paisagens } from "./imagens-privadas.ts";
import { catalogoSimulado } from "./privacidade-imagens.ts";

let com: Awaited<ReturnType<typeof abrirServico>> | undefined;
let sem: typeof com;
const tamanho = { width: 900, height: 600 };
test.skip(process.env.CAPTURAS !== "1", "Somente na rodada de capturas.");
test.beforeEach(async ({ browserName: _ }, info) => {
  test.skip(!info.project.name.startsWith("next"), "Este roteiro usa o site compilado.");
  test.setTimeout(120_000);
});
test.afterAll(async () => {
  await com?.parar();
  await sem?.parar();
});
test.use({
  baseURL: async ({ browserName: _ }, usar) => {
    com ??= await abrirServico(true);
    await usar(com.origem);
  },
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
  actionTimeout: 12_000,
});
test.afterEach(async ({ page }, info) => {
  if (info.status !== "failed" && info.status !== "timedOut") return;
  if (!page.isClosed())
    await page
      .screenshot({
        path: fileURLToPath(
          new URL(
            `../../../test-results/fidelidade/MS-57/falha-${info.testId}.png`,
            import.meta.url,
          ),
        ),
      })
      .catch(() => {});
});

async function registrar(page: Page, nome: string, area?: Locator, celular = false) {
  const pasta = new URL("../../../test-results/fidelidade/MS-57/", import.meta.url);
  const original = page.viewportSize();
  for (const tema of ["claro", "grafite"]) {
    const medida = celular ? { width: 390, height: 844 } : tamanho;
    await page.setViewportSize(medida);
    await page.emulateMedia({
      colorScheme: tema === "grafite" ? "dark" : "light",
      reducedMotion: "reduce",
    });
    await page.evaluate((valor) => {
      document.documentElement.setAttribute("data-mc-theme", valor);
      return document.fonts.ready.then(() => true);
    }, tema);
    if (area) {
      await area.evaluate((e) => e.scrollIntoView({ block: "center" }));
      await expect(area).toBeInViewport();
      const cabe = await area.evaluate((e) => {
        const d = e.closest("dialog");
        return d && d.scrollWidth <= d.clientWidth + 1 && e.scrollWidth <= e.clientWidth + 1;
      });
      expect(cabe, `Área visível em ${nome}, ${tema} e ${medida.width}px`).toBe(true);
    }
    await page.screenshot({
      path: fileURLToPath(new URL(`${nome}-${tema}-${medida.width}.png`, pasta)),
      animations: "disabled",
      style: "nextjs-portal { display:none; }",
    });
  }
  if (original) await page.setViewportSize(original);
}

async function abrir(page: Page, ligada = true) {
  const imagens = await paisagens(page);
  const catalogo = catalogoSimulado();
  await page.route("**/api/v1/consultas/resumoDaBiblioteca", async (rota) => {
    const resposta = await rota.fetch();
    const json = await resposta.json();
    json.data.busca_de_capas = ligada;
    await rota.fulfill({ response: resposta, json });
  });
  await page.route("**/api/v1/consultas/procurarCapas", (rota) =>
    rota.fulfill({ json: { data: catalogo.procurar(rota.request().postDataJSON()) } }),
  );
  await page.route("**/api/v1/capas/*", (rota) =>
    rota.fulfill({
      contentType: "image/png",
      body: Buffer.from(imagens.verde.split(",")[1] ?? "", "base64"),
    }),
  );
  await botao(page, "Abrir menu").click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await botao(page, "Adicionar livro").first().click();
  const janela = dialogo(page, "Adicionar livro");
  await janela.getByLabel("Título").fill("Mar aberto");
  return { janela, imagens, catalogo };
}

const grupo = (janela: Locator) => janela.getByRole("group", { name: "Capa", exact: true });
const previa = (janela: Locator) => janela.locator(".biblioteca-previa-capa img[data-pronta=true]");
const daEstante = (page: Page) =>
  botao(page, "Mar aberto").locator(".biblioteca-impressao img[data-pronta=true]");
async function foto(page: Page, janela: Locator, dados: string, nome: string) {
  const enviar = botao(janela, "Enviar uma foto");
  const amostra = {
    name: "amostra.png",
    mimeType: "image/png",
    buffer: Buffer.from(dados.split(",")[1] ?? "", "base64"),
  };
  if (nome === "02-recortar") {
    const [escolher] = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 12_000 }),
      enviar.press("Enter"),
    ]);
    await escolher.setFiles(amostra);
  } else {
    await janela.locator('input[type="file"]').setInputFiles(amostra);
  }
  const recorte = dialogo(page, "Recortar foto da capa");
  await expect(recorte).toBeVisible();
  for (const name of ["Ampliação", "Posição horizontal", "Posição vertical"]) {
    const ajuste = recorte.getByRole("slider", { name });
    await ajuste.focus();
    const antes = await ajuste.inputValue();
    await page.keyboard.press("ArrowRight");
    await expect(ajuste).not.toHaveValue(antes);
  }
  const aplicar = botao(recorte, "Aplicar recorte");
  await aplicar.focus();
  const quadro = recorte.getByRole("img", { name: "Prévia do recorte" });
  await expect(quadro).toBeVisible();
  const proporcao = await quadro.evaluate((el) => el.clientWidth / el.clientHeight);
  expect(proporcao).toBeCloseTo(2 / 3, 2);
  // A imagem é maior que a máscara de recorte. Quem precisa caber é a janela inteira.
  await registrar(page, nome, recorte.locator(".dialogo-corpo"));
  await aplicar.press("Enter");
  await expect(recorte).toBeHidden();
  await expect(enviar).toBeFocused();
  await expect(previa(janela)).toHaveAttribute("src", /^data:image/);
  await expect(grupo(janela).getByText("Foto própria")).toBeVisible();
}

async function internet(janela: Locator) {
  const busca = botao(janela, "Buscar na internet");
  await busca.press("Enter");
  const opcao = janela.getByRole("button", { name: /Escolher capa de Mar aberto/ });
  await expect(opcao).toBeEnabled();
  await opcao.press("Enter");
  await expect(busca).toBeFocused();
  await expect(previa(janela)).toHaveAttribute("src", /\/api\/v1\/capas\//);
}

test("teclado, foto na criação, queda de envio, repetição e as três telas", async ({ page }) => {
  await entrar(page, await criarConta());
  const { janela, imagens, catalogo } = await abrir(page);
  const comandos: string[] = [];
  const finalidades: string[] = [];
  let queda = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/v1/arquivos/pedir")) finalidades.push(r.postDataJSON().purpose);
    if (r.url().endsWith("/api/v1/comandos")) comandos.push(r.postDataJSON().command);
  });
  await page.route("**/*", (rota) => {
    if (rota.request().method() === "PUT" && !queda) {
      queda++;
      return rota.abort("internetdisconnected");
    }
    return rota.fallback();
  });
  await expect(botao(janela, "Enviar uma foto")).toBeVisible();
  await expect(grupo(janela).getByRole("link", { name: "Open Library" })).toHaveAttribute(
    "href",
    "https://openlibrary.org/",
  );
  const acessivel = await grupo(janela).ariaSnapshot();
  for (const texto of [
    "Enviar uma foto",
    "Buscar na internet",
    "Usar capa ilustrada",
    "Open Library",
  ])
    expect(acessivel).toContain(texto);
  await registrar(page, "01-criar", grupo(janela));
  await foto(page, janela, imagens.azul, "02-recortar");
  await registrar(page, "03-foto", grupo(janela));
  await botao(janela, "Adicionar ao painel").press("Enter");
  await expect(janela.getByText(/Livro adicionado com a capa ilustrada/)).toBeVisible();
  expect(queda).toBe(1);
  const repetir = botao(janela, "Tentar de novo");
  await expect(repetir).toBeFocused();
  await registrar(page, "04-falha");
  await repetir.press("Enter");
  await expect(janela).toBeHidden();
  const salva = daEstante(page);
  await expect(salva).toHaveAttribute("src", /^data:image/);
  expect(await salva.evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight])).toEqual([
    800, 1200,
  ]);
  expect(comandos.filter((op) => op === "criarLivro")).toHaveLength(1);
  expect(comandos.indexOf("criarLivro")).toBeLessThan(comandos.indexOf("alterarCapaDoLivro"));
  expect(new Set(finalidades)).toEqual(new Set(["capa_livro"]));
  expect(catalogo.entradas).toEqual([]);
  const imagem = await salva.getAttribute("src");
  await registrar(page, "05-estante");
  await botao(page, "Mar aberto").click();
  await expect(page.getByRole("heading", { name: "Detalhes do livro" })).toBeVisible();
  const ficha = page
    .locator(".biblioteca-livro .biblioteca-impressao img[data-pronta=true]")
    .first();
  await expect(ficha).toBeVisible();
  expect((await ficha.getAttribute("src")) === imagem).toBe(true);
  await registrar(page, "06-ficha");
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const painel = page.locator(".biblioteca-painel .biblioteca-impressao img[data-pronta=true]");
  await expect(painel).toBeVisible();
  expect((await painel.getAttribute("src")) === imagem).toBe(true);
  await painel.scrollIntoViewIfNeeded();
  await registrar(page, "07-painel");
});

for (const etapa of ["guardar o arquivo", "gravar no livro"] as const)
  test(`erro do serviço ao ${etapa}, e Tentar de novo continua do ponto certo`, async ({ page }) => {
    await entrar(page, await criarConta());
    const { janela, imagens } = await abrir(page);
    let erro = true;
    let recusas = 0;
    let envios = 0;
    const criados: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/v1/comandos") && r.postDataJSON().command === "criarLivro")
        criados.push(r.postDataJSON().entity_id);
    });
    await page.route("**/*", (rota) => {
      const r = rota.request();
      const arquivo = r.method() === "PUT";
      const grava =
        r.url().endsWith("/api/v1/comandos") &&
        r.postDataJSON().command === "alterarCapaDoLivro" &&
        "photo_id" in r.postDataJSON().changes;
      if (erro && (etapa === "guardar o arquivo" ? arquivo : grava)) {
        recusas++;
        return rota.fulfill({ status: 500, json: { error: { code: "interno", message: "x" } } });
      }
      if (arquivo) envios++;
      return rota.fallback();
    });
    await foto(page, janela, imagens.azul, "20-erro");
    await botao(janela, "Adicionar ao painel").click();
    await expect(janela.getByText(/Livro adicionado com a capa ilustrada/)).toBeVisible({
      timeout: 60_000,
    });
    expect(recusas).toBeGreaterThan(0);
    expect(envios).toBe(etapa === "guardar o arquivo" ? 0 : 1);
    erro = false;
    await botao(janela, "Tentar de novo").click();
    await expect(janela).toBeHidden();
    await expect(daEstante(page)).toHaveAttribute("src", /^data:image/);
    expect(envios).toBe(1);
    expect(new Set(criados).size).toBe(1);
    await page.reload();
    await expect(botao(page, "Mar aberto")).toHaveCount(1);
    await expect(daEstante(page)).toHaveAttribute("src", /^data:image/);
  });

test("troca da internet para a foto, da foto para a internet e volta à ilustrada", async ({
  page,
}) => {
  await entrar(page, await criarConta());
  const { janela, imagens } = await abrir(page);
  await internet(janela);
  await botao(janela, "Adicionar ao painel").click();
  await expect(janela).toBeHidden();
  const salva = daEstante(page);
  await expect(salva).toHaveAttribute("src", "/api/v1/capas/210");
  const edicao = dialogo(page, "Editar obra");
  const editar = async () => {
    await botao(page, "Editar Mar aberto").click();
    await expect(botao(edicao, "Enviar uma foto")).toBeVisible();
  };
  const salvar = async () => {
    await botao(edicao, "Salvar").click();
    await expect(edicao).toBeHidden();
  };
  await editar();
  await expect(previa(edicao)).toHaveAttribute("src", "/api/v1/capas/210");
  await registrar(page, "08-editar", grupo(edicao));
  await registrar(page, "08-editar", grupo(edicao), true);
  await foto(page, edicao, imagens.azul, "09-recorte-edicao");
  await salvar();
  await expect(salva).toHaveAttribute("src", /^data:image/);
  await editar();
  await expect(previa(edicao)).toHaveAttribute("src", /^data:image/);
  await registrar(page, "10-editar-foto", grupo(edicao));
  await internet(edicao);
  await registrar(page, "11-troca", grupo(edicao));
  await salvar();
  await expect(salva).toHaveAttribute("src", "/api/v1/capas/220");
  await editar();
  await botao(edicao, "Usar capa ilustrada").click();
  await expect(previa(edicao)).toHaveCount(0);
  await salvar();
  await expect(salva).toHaveCount(0);
  await editar();
  await foto(page, edicao, imagens.verde, "12-outra-foto");
  await salvar();
  await expect(salva).toHaveAttribute("src", /^data:image/);
  await editar();
  await botao(edicao, "Usar capa ilustrada").click();
  await salvar();
  await expect(salva).toHaveCount(0);
  await page.reload();
  await expect(botao(page, "Mar aberto")).toBeVisible();
  await expect(salva).toHaveCount(0);
  await registrar(page, "13-ilustrada");
});

test("busca lenta, vazia e indisponível, sem perder a foto", async ({ page }) => {
  await entrar(page, await criarConta());
  const { janela } = await abrir(page);
  await expect(botao(janela, "Enviar uma foto")).toBeVisible();
  await registrar(page, "01-criar", grupo(janela), true);
  let liberar = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  let primeira = true;
  await page.route("**/api/v1/consultas/procurarCapas", async (rota) => {
    const situacao = primeira ? "ok" : "indisponivel";
    if (primeira) await espera;
    primeira = false;
    await rota.fulfill({ json: { data: { situacao, capas: [] } } });
  });
  const busca = botao(janela, "Buscar na internet");
  await busca.click();
  try {
    await expect(janela.getByText(/demorando.*enviar uma foto/)).toBeVisible();
    await expect(botao(janela, "Enviar uma foto")).toBeEnabled();
    await registrar(page, "14-lenta", grupo(janela));
  } finally {
    liberar();
  }
  await expect(janela.getByText(/Nenhuma capa.*enviar uma foto/)).toBeVisible();
  await registrar(page, "15-vazia", grupo(janela));
  await busca.click();
  await expect(janela.getByText(/indisponível.*enviar uma foto/)).toBeVisible();
  await registrar(page, "16-indisponivel", grupo(janela));
});

for (const [armazenamento, busca] of [
  [false, false],
  [false, true],
  [true, false],
] as const) {
  test(`opções com armazenamento ${armazenamento} e busca ${busca}`, async ({
    browser,
    baseURL,
  }) => {
    if (!armazenamento) sem ??= await abrirServico(false);
    const origem = armazenamento ? baseURL : sem?.origem;
    if (!origem) throw new Error("Falta o serviço simulado.");
    const page = await browser.newPage({
      baseURL: origem,
      locale: "pt-BR",
      reducedMotion: "reduce",
      viewport: { width: 1440, height: 900 },
    });
    try {
      await entrar(page, await criarConta());
      const { janela } = await abrir(page, busca);
      if (armazenamento) await expect(botao(janela, "Enviar uma foto")).toBeVisible();
      else await expect(botao(janela, "Enviar uma foto")).toHaveCount(0);
      await expect(botao(janela, "Buscar na internet")).toHaveCount(busca ? 1 : 0);
      await expect(botao(janela, "Usar capa ilustrada")).toHaveCount(
        busca || armazenamento ? 1 : 0,
      );
      await expect(grupo(janela)).toHaveCount(busca || armazenamento ? 1 : 0);
      await registrar(
        page,
        busca ? "17-so-busca" : armazenamento ? "18-so-foto" : "19-desligadas",
        busca || armazenamento ? grupo(janela) : undefined,
      );
    } finally {
      await page.close();
    }
  });
}
