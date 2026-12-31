import { lerProduto } from "@app/base/produto";
import { expect, type Locator, test } from "@playwright/test";
import { capturarParaAprovacao } from "../../web/roteiro/capturas.ts";

const cores = {
  claro: [0x6f87ec, 0x304bc6, 0x1c1d21],
  grafite: [0x96aeff, 0xfafaf5, 0xf5f5f2],
};

/** Mede o PNG pintado na janela. O SVG sozinho não inclui o efeito do tema da página. */
async function medir(marca: Locator, tema: keyof typeof cores) {
  const png = await marca.screenshot({ animations: "disabled" });
  return marca.page().evaluate(
    async ({ imagem, paleta }) => {
      const foto = new Image();
      foto.src = `data:image/png;base64,${imagem}`;
      await foto.decode();
      const tela = document.createElement("canvas");
      tela.width = foto.width;
      tela.height = foto.height;
      const contexto = tela.getContext("2d");
      if (!contexto) throw new Error("Canvas indisponível");
      contexto.drawImage(foto, 0, 0);
      const { data } = contexto.getImageData(0, 0, tela.width, tela.height);
      return paleta.map((cor, parte) => {
        let total = 0;
        for (let i = 0; i < data.length; i += 4) {
          // A vela e o barco ocupam o primeiro quarto. O nome vem depois.
          const x = (i / 4) % tela.width;
          const simbolo = x < tela.width / 4;
          if (parte === 2 ? simbolo : !simbolo) continue;
          if (
            data[i] === cor >> 16 &&
            data[i + 1] === ((cor >> 8) & 255) &&
            data[i + 2] === (cor & 255)
          )
            total++;
        }
        return total;
      });
    },
    { imagem: png.toString("base64"), paleta: cores[tema] },
  );
}

async function conferir(marca: Locator, tema: keyof typeof cores, modo: string) {
  await expect
    .soft(async () => {
      const [vela, barco, nome] = await medir(marca, tema);
      expect(vela, `${modo} ${tema}: vela`).toBeGreaterThan(10);
      expect(barco, `${modo} ${tema}: barco`).toBeGreaterThan(10);
      expect(nome, `${modo} ${tema}: nome`).toBeGreaterThan(50);
    })
    .toPass({ timeout: 2500 });
}

for (const tela of ["Entrada", "Menu"] as const) {
  for (const sistema of ["light", "dark"] as const) {
    test(`cores da assinatura em ${tela} com sistema ${sistema}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: sistema, reducedMotion: "reduce" });
      // O leitor nativo também entrega a diretiva de estilo nos arquivos de imagem.
      await page.route("**/*.svg", async (rota) => {
        const resposta = await rota.fetch();
        await rota.fulfill({
          response: resposta,
          headers: {
            ...resposta.headers(),
            "content-security-policy": "default-src 'none'; style-src 'self'; img-src 'self' data:",
          },
        });
      });
      await page.goto(tela === "Entrada" ? "/?acesso=entrada" : "/");
      if (tela === "Menu") {
        await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
        await page.getByRole("button", { name: "Fixar menu", exact: true }).click();
        await expect(
          page.getByRole("button", { name: "Desafixar menu", exact: true }),
        ).toBeEnabled();
        await page.mouse.move(0, 0);
      }
      const marca = page.getByRole("img", { name: lerProduto().nome, exact: true });
      await expect(marca).toBeVisible();
      await marca.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        await document.fonts.ready;
      });
      const escolha = sistema === "light" ? "grafite" : "claro";
      const automatico = sistema === "light" ? "claro" : "grafite";
      for (const tema of [escolha, automatico] as const) {
        await page.evaluate(
          (valor) => {
            if (valor) document.documentElement.dataset.mcTheme = valor;
            else document.documentElement.removeAttribute("data-mc-theme");
          },
          tema === escolha ? tema : null,
        );
        const modo = tema === escolha ? "escolhido" : "automático";
        await conferir(marca, tema, modo);
        await capturarParaAprovacao(page, {
          ticket: "MS-26",
          titulo: "Marca no Mac",
          tela,
          estado: modo,
          tema,
          largura: 1440,
        });
        // Simula também uma imagem que recebe só a aparência do sistema.
        if (tema === escolha) {
          await marca.evaluate((img, valor) => {
            img.style.colorScheme = valor;
          }, sistema);
          await conferir(marca, tema, "imagem isolada");
          await marca.evaluate((img) => {
            img.style.removeProperty("color-scheme");
          });
        }
      }
    });
  }
}
