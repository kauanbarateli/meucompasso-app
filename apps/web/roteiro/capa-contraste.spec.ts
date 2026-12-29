import { expect, test } from "./casca.ts";
import { observarCapa } from "./diagnostico-da-capa.ts";

for (const tema of ["light", "dark"] as const) {
  test(`a saudação mantém contraste sobre imagens sintéticas no tema ${tema}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A prova usa a guarda privada da casca web.");
    const diagnosticar = observarCapa(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    for (const padrao of ["branco", "preto", "xadrez"] as const) {
      const png = await page.evaluate((escolha) => {
        const quadro = document.createElement("canvas");
        quadro.width = 1224;
        quadro.height = 400;
        const ctx = quadro.getContext("2d");
        if (!ctx) throw new Error("Canvas indisponível.");
        ctx.fillStyle = escolha === "preto" ? "black" : "white";
        ctx.fillRect(0, 0, quadro.width, quadro.height);
        if (escolha === "xadrez") {
          ctx.fillStyle = "black";
          for (let y = 0; y < quadro.height; y += 40)
            for (let x = 0; x < quadro.width; x += 40)
              if ((x / 40 + y / 40) % 2 === 0) ctx.fillRect(x, y, 40, 40);
        }
        return quadro.toDataURL("image/png").split(",")[1];
      }, padrao);
      await page.getByRole("link", { name: /Minha conta/ }).click();
      await page
        .locator("section.conta-aparencia")
        .getByRole("button", { name: "Escolher imagem do Painel" })
        .click();
      const janela = page.getByRole("dialog", { name: "Imagem do Painel" });
      await janela.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles({
        name: `${padrao}.png`,
        mimeType: "image/png",
        buffer: Buffer.from(png ?? "", "base64"),
      });
      await janela.getByRole("button", { name: "Aplicar imagem" }).click();
      await diagnosticar(janela, ["branco.png", "preto.png", "xadrez.png"]);
      await page.getByRole("link", { name: "Painel", exact: true }).click();
      const cabecalho = page.locator(".painel-cabecalho--capa");
      await expect(cabecalho.locator("img")).toHaveAttribute("src", /^data:image\//);
      await cabecalho.scrollIntoViewIfNeeded();
      await expect(cabecalho.locator("p")).toBeVisible();
      await cabecalho.locator("img").evaluate((el) => (el as HTMLImageElement).decode());
      const regioes = await cabecalho.evaluate((raiz) => {
        // Esconda só as letras. O fundo das duas linhas faz parte da medida.
        return [raiz.querySelector("h1 span"), raiz.querySelector("p span")].map((el) => {
          if (!(el instanceof HTMLElement)) throw new Error("Texto ausente.");
          const faixa = document.createRange();
          faixa.selectNodeContents(el);
          const caixa = faixa.getBoundingClientRect();
          const cor = getComputedStyle(el).color;
          el.style.visibility = "hidden";
          return { x: caixa.x, y: caixa.y, width: caixa.width, height: caixa.height, cor };
        });
      });
      const dados = (await page.screenshot()).toString("base64");
      const contrastes = await page.evaluate(
        async ({ dados, regioes }) => {
          const imagem = new Image();
          imagem.src = `data:image/png;base64,${dados}`;
          await imagem.decode();
          const quadro = document.createElement("canvas");
          quadro.width = imagem.width;
          quadro.height = imagem.height;
          const ctx = quadro.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("Canvas indisponível.");
          ctx.drawImage(imagem, 0, 0);
          const escala = imagem.width / innerWidth;
          const luz = (r: number, g: number, b: number) =>
            [r, g, b].reduce((soma, canal, i) => {
              const x = canal / 255;
              return (
                soma +
                (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) *
                  ([0.2126, 0.7152, 0.0722][i] ?? 0)
              );
            }, 0);
          return regioes.map((regiao) => {
            const cor = (regiao.cor.match(/\d+/g) ?? []).map(Number);
            const frente = luz(cor[0] ?? 0, cor[1] ?? 0, cor[2] ?? 0);
            const pixels = ctx.getImageData(
              Math.floor(regiao.x * escala),
              Math.floor(regiao.y * escala),
              Math.ceil(regiao.width * escala),
              Math.ceil(regiao.height * escala),
            ).data;
            let minimo = Infinity;
            for (let i = 0; i < pixels.length; i += 4) {
              const fundo = luz(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0);
              minimo = Math.min(
                minimo,
                (Math.max(frente, fundo) + 0.05) / (Math.min(frente, fundo) + 0.05),
              );
            }
            return minimo;
          });
        },
        { dados, regioes },
      );
      for (const contraste of contrastes)
        expect(contraste, `${tema} ${padrao}`).toBeGreaterThanOrEqual(4.5);
      await cabecalho.locator("h1 span, p span").evaluateAll((itens) =>
        itens.forEach((el) => {
          (el as HTMLElement).style.visibility = "";
        }),
      );
    }
  });
}
