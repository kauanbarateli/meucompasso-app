import { lerProduto } from "@app/base/produto";
import { expect, test } from "./casca.ts";

test("a marca configurada carrega como imagem também no pacote", async ({ page, app }) => {
  await app.abrir();
  // A Cápsula fechada recorta só o símbolo. A assinatura completa fica no painel.
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
  const endereco = lerProduto().marca.assinatura;
  if (!endereco) throw new Error("Assinatura não configurada.");
  await expect(marca).toHaveAttribute("src", `/${endereco.replace(/^\.\//, "")}`);
  await expect
    .poll(() => marca.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  await expect(marca).toHaveAttribute("width", "170");
  await expect(marca).toHaveAttribute("height", "35.2381");
});

test("marca no Grafite é branca", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await app.abrir();
  // A Cápsula fechada recorta só o símbolo. A assinatura completa fica no painel.
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
  await marca.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const menu = el.closest<HTMLElement>(".menu");
    if (!el.parentElement || !menu) throw new Error("Menu ausente");
    // O recorte arredonda as bordas da imagem para fora. Neutralizar também
    // o botão e o vidro sob essas duas linhas de pixels, sem tocar na marca.
    for (let fundo: HTMLElement | null = el.parentElement; fundo; fundo = fundo.parentElement) {
      fundo.style.background = "black";
      if (fundo === menu) break;
    }
  });
  const captura = (await marca.screenshot()).toString("base64");
  const medida = await page.evaluate(async (dados) => {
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
    let brancos = 0;
    let coloridos = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      if (r === 255 && g === 255 && b === 255) brancos++;
      if (r !== g || g !== b) coloridos++;
    }
    return { brancos, coloridos };
  }, captura);
  expect(medida.brancos).toBeGreaterThan(0);
  expect(medida.coloridos).toBe(0);
});

for (const tema of ["light", "dark"] as const) {
  test(`arquivo ausente mantém o nome legível em ${tema}`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: tema });
    await page.route("**/assinatura.svg", (rota) => rota.abort());
    await app.abrir();
    // A Cápsula fechada recorta só o símbolo. A assinatura completa fica no painel.
    await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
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
  // A Cápsula fechada recorta só o símbolo. A assinatura completa fica no painel.
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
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
