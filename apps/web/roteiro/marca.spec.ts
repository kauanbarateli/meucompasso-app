import { lerProduto } from "@app/base/produto";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

async function pinIndex(page: Page) {
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.getByRole("button", { name: "Fixar menu", exact: true }).click();
  await expect(page.getByRole("button", { name: "Desafixar menu", exact: true })).toBeEnabled();
}

async function capturarMarca(page: Page, tela: string, tema: "grafite" | "claro") {
  const largura = page.viewportSize()?.width;
  if (!largura) return;
  await capturarParaAprovacao(page, {
    ticket: "MS-02",
    titulo: "Identidade visual",
    tela,
    estado: "Marca",
    tema,
    largura,
  });
}

test("a marca configurada carrega como imagem também no pacote", async ({ page, app }) => {
  await app.abrir();
  const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
  const icon = lerProduto().marca.icone;
  if (!icon) throw new Error("Ícone não configurado.");
  await expect(marca).toHaveAttribute("src", `/${icon.replace(/^\.\//, "")}`);
  await marca.evaluate((img: HTMLImageElement) => img.decode());
  await expect(marca).toHaveAttribute("width", "32");
  await expect(marca).toHaveAttribute("height", "32");
  await pinIndex(page);
  const endereco = lerProduto().marca.assinatura;
  if (!endereco) throw new Error("Assinatura não configurada.");
  await expect(marca).toHaveAttribute("src", `/${endereco.replace(/^\.\//, "")}`);
  await expect
    .poll(() => marca.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  await expect(marca).toHaveAttribute("width", "150");
  await expect(marca).toHaveAttribute("height", "35");
});

// A tela tinha um filtro monocromático. Agora o SVG mantém as cores das velas e
// acompanha o tema do app, mesmo quando ele contraria o sistema.
for (const [tema, sistema, vela, hull, nome] of [
  ["grafite", "light", "#96aeff", "#fafaf5", "#f5f5f2"],
  ["claro", "dark", "#6f87ec", "#304bc6", "#1c1d21"],
] as const) {
  test(`a assinatura usa as cores de ${tema} com sistema em ${sistema}`, async ({
    page,
    app,
  }, info) => {
    await page.emulateMedia({ colorScheme: sistema });
    await app.abrir();
    await pinIndex(page);
    const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
    await marca.evaluate(async (img: HTMLImageElement, escolha) => {
      await img.decode();
      document.documentElement.dataset.mcTheme = escolha;
    }, tema);
    await expect(marca).toHaveCSS("filter", "none");
    const caixa = await marca.boundingBox();
    if (!caixa) throw new Error("Assinatura ausente");
    expect(caixa.width / caixa.height).toBeCloseTo(187.5 / 44, 2);

    await capturarMarca(page, `Menu ${info.project.name}`, tema);
    // O recorte inclui pixels do vidro e do botão. Isole a arte só para a medição.
    await marca.evaluate((el) => {
      const menu = el.closest<HTMLElement>(".menu");
      if (!el.parentElement || !menu) throw new Error("Menu ausente");
      for (let fundo: HTMLElement | null = el.parentElement; fundo; fundo = fundo.parentElement) {
        fundo.style.background = "black";
        if (fundo === menu) break;
      }
    });
    const captura = (await marca.screenshot()).toString("base64");
    const cores = await page.evaluate(async (dados) => {
      const imagem = new Image();
      imagem.src = `data:image/png;base64,${dados}`;
      await imagem.decode();
      const tela = document.createElement("canvas");
      tela.width = imagem.width;
      tela.height = imagem.height;
      const contexto = tela.getContext("2d");
      if (!contexto) throw new Error("Canvas indisponível");
      contexto.drawImage(imagem, 0, 0);
      const pixels = contexto.getImageData(0, 0, tela.width, tela.height).data;
      const contagem: Record<string, number> = {};
      for (let i = 0; i < pixels.length; i += 4) {
        const cor = `#${Array.from(pixels.subarray(i, i + 3), (n) => n.toString(16).padStart(2, "0")).join("")}`;
        contagem[cor] = (contagem[cor] ?? 0) + 1;
      }
      return contagem;
    }, captura);
    expect(cores[vela] ?? 0).toBeGreaterThan(10);
    expect(cores[hull] ?? 0).toBeGreaterThan(10);
    expect(cores[nome] ?? 0).toBeGreaterThan(50);
  });
}

for (const tema of ["light", "dark"] as const) {
  test(`arquivo ausente mantém o nome legível em ${tema}`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: tema });
    const path = lerProduto().marca.assinatura;
    if (!path) throw new Error("Assinatura não configurada.");
    await page.route(`**/${path.replace(/^\.\//, "")}`, (rota) => rota.abort());
    await app.abrir();
    await pinIndex(page);
    const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
    await expect(marca).toBeVisible();
    await expect(marca).toHaveAttribute("alt", lerProduto().nome);
    await expect
      .poll(() => marca.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth === 0))
      .toBe(true);
    const cor = await marca.evaluate((el) => {
      const prova = document.createElement("span");
      prova.style.color = "var(--mc-texto-principal)";
      document.body.append(prova);
      const esperada = getComputedStyle(prova).color;
      prova.remove();
      return { atual: getComputedStyle(el).color, esperada };
    });
    expect(cor.atual).toBe(cor.esperada);
  });
}

test("a assinatura carrega mesmo em endereço aninhado", async ({ page, app }) => {
  await app.abrir();
  await pinIndex(page);
  await page.evaluate(() => history.replaceState(history.state, "", "/caminho/sintetico"));
  const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
  await marca.evaluate((imagem: HTMLImageElement) => {
    const endereco = imagem.getAttribute("src") ?? "";
    imagem.removeAttribute("src");
    imagem.setAttribute("src", endereco);
  });
  await expect
    .poll(() =>
      marca.evaluate((imagem: HTMLImageElement) => imagem.complete && imagem.naturalWidth > 0),
    )
    .toBe(true);
});

test("a aba, a entrada e os documentos exibem a marca configurada", async ({ page, casca }) => {
  test.skip(casca !== "next", "A aba pública e os documentos são do site.");
  const { nome, marca } = lerProduto();
  if (!marca.icone) throw new Error("Ícone não configurado.");
  const icone = marca.icone.replace(/^\.\//, "/");
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({ colorScheme: tema === "claro" ? "light" : "dark" });
    await page.goto("/entrar");
    await expect(page).toHaveTitle(nome);
    await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute(
      "href",
      icone,
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      icone.replace(/\.svg$/, "-atalho.png"),
    );
    const assinatura = page.getByRole("img", { name: nome, exact: true });
    await expect(assinatura).toBeVisible();
    await assinatura.evaluate((img: HTMLImageElement) => img.decode());
    await capturarMarca(page, "Entrada", tema);
    for (const rota of ["/privacidade", "/termos"]) {
      await page.goto(rota);
      await expect(page.locator(".legal-produto")).toHaveText(nome);
      await expect(page.locator("main")).toContainText(nome);
      expect(await page.title()).toContain(nome);
      await capturarMarca(page, rota.slice(1), tema);
    }
  }
});
