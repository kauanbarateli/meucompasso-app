// capturas: mc30-01ms39 --project=next
// Foto do perfil e capa de projeto com imagens desenhadas na hora, no armazenamento de ensaio.
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

// O serviço comum das capturas tem a data parada, e a sessão aberta nele já nasce vencida para o
// navegador. Este sobe a mesma compilação com o relógio de verdade e o armazenamento de ensaio.
let servico: Awaited<ReturnType<typeof subirComCofre>> | undefined;
test.beforeAll(async () => {
  process.env.ARQUIVOS_SIMULADOS = "1";
  servico = await subirComCofre("start", crypto.randomUUID());
});
test.afterAll(async () => {
  await servico?.parar();
});
test.use({
  baseURL: async ({ browserName: _ }, usar) => {
    await usar(servico?.origem);
  },
});

/** Céu, sol e dois morros: dá para ver o recorte sem usar imagem de ninguém. */
async function desenhar(page: Page, largura: number, altura: number) {
  const dados = await page.evaluate(
    ([l, a]) => {
      const tela = document.createElement("canvas");
      tela.width = l as number;
      tela.height = a as number;
      const c = tela.getContext("2d");
      if (!c) throw new Error("A imagem de ensaio precisa de um canvas 2D.");
      const ceu = c.createLinearGradient(0, 0, 0, tela.height);
      ceu.addColorStop(0, "#2f5d8c");
      ceu.addColorStop(1, "#f2c48d");
      c.fillStyle = ceu;
      c.fillRect(0, 0, tela.width, tela.height);
      c.fillStyle = "#f7e3a1";
      c.beginPath();
      c.arc(tela.width * 0.64, tela.height * 0.36, tela.height * 0.12, 0, Math.PI * 2);
      c.fill();
      for (const [cor, base, topo] of [
        ["#3d6b59", 0.74, 0.42],
        ["#23443b", 0.86, 0.6],
      ] as const) {
        c.fillStyle = cor;
        c.beginPath();
        c.moveTo(0, tela.height * base);
        c.quadraticCurveTo(tela.width * 0.3, tela.height * topo, tela.width, tela.height * base);
        c.lineTo(tela.width, tela.height);
        c.lineTo(0, tela.height);
        c.fill();
      }
      return tela.toDataURL("image/png").split(",")[1] ?? "";
    },
    [largura, altura],
  );
  return { name: "ensaio.png", mimeType: "image/png", buffer: Buffer.from(dados, "base64") };
}

async function fotografar(page: Page, tela: string, estado: string) {
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    for (const largura of [1440, 390] as const) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      await page.evaluate((modo) => {
        document.documentElement.setAttribute("data-mc-theme", modo);
      }, tema);
      await capturarParaAprovacao(
        page,
        { ticket: "MS-39", titulo: "Fotos e capas", tela, estado, tema, largura },
        { style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("a foto do perfil", async ({ page, app, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const janela = page.getByRole("dialog", { name: "Editar perfil" });
  await janela.getByRole("button", { name: "Alterar foto" }).click();
  await janela
    .getByLabel("Escolher uma imagem JPEG ou PNG")
    .setInputFiles(await desenhar(page, 800, 800));
  await janela.getByRole("button", { name: "Usar esta foto" }).click();
  await expect(janela.locator(".conta-avatar img")).toHaveAttribute("src", /^data:image\//);
  await fotografar(page, "perfil", "editar-com-foto");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela).toBeHidden();
  await expect(page.locator(".conta-avatar img").first()).toBeVisible();
  await fotografar(page, "perfil", "minha-conta");
});

test("a capa de projeto", async ({ page, app, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto de ensaio");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Escolher capa" }).click();
  const recorte = page.getByRole("dialog", { name: "Capa do projeto" });
  await recorte
    .getByLabel("Escolher imagem JPEG ou PNG")
    .setInputFiles(await desenhar(page, 1600, 900));
  await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(recorte).toBeHidden();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
  await fotografar(page, "capa", "projeto");
  await page.getByRole("button", { name: "‹ Todos os projetos" }).click();
  await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
  await fotografar(page, "capa", "lista");
});
