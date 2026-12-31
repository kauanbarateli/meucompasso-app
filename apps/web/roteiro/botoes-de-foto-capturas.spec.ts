// capturas: MS-45 --project=next
// A janela do perfil e o projeto, com e sem armazenamento, com imagens desenhadas na hora.
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

// O serviço comum das capturas tem a data parada, e a sessão aberta nele já nasce vencida para o
// navegador. Estes sobem a mesma compilação com o relógio de verdade, com e sem armazenamento.
type Servico = Awaited<ReturnType<typeof subirComCofre>>;
let comArmazenamento: Servico | undefined;
let semArmazenamento: Servico | undefined;
test.beforeAll(async () => {
  process.env.ARQUIVOS_SIMULADOS = "1";
  comArmazenamento = await subirComCofre("start", crypto.randomUUID());
  process.env.ARQUIVOS_SIMULADOS = "";
  semArmazenamento = await subirComCofre("start", crypto.randomUUID());
  process.env.ARQUIVOS_SIMULADOS = "1";
});
test.afterAll(async () => {
  await comArmazenamento?.parar();
  await semArmazenamento?.parar();
});

/** Duas faixas e um círculo: dá para ver que há imagem sem usar a de ninguém. */
async function desenhar(page: Page, largura: number, altura: number) {
  const desenho = await page.evaluate(
    ({ largura, altura }) => {
      const tela = document.createElement("canvas");
      tela.width = largura;
      tela.height = altura;
      const c = tela.getContext("2d");
      if (!c) throw new Error("A imagem de ensaio precisa de um canvas 2D.");
      c.fillStyle = "#2f5d8c";
      c.fillRect(0, 0, largura, altura);
      c.fillStyle = "#3d6b59";
      c.fillRect(0, altura * 0.65, largura, altura * 0.35);
      c.fillStyle = "#f7e3a1";
      c.beginPath();
      c.arc(largura * 0.62, altura * 0.38, altura * 0.14, 0, Math.PI * 2);
      c.fill();
      return tela.toDataURL("image/png").split(",")[1] ?? "";
    },
    { largura, altura },
  );
  return { name: "ensaio.png", mimeType: "image/png", buffer: Buffer.from(desenho, "base64") };
}

async function capturar(page: Page, titulo: string, tela: string, estado: string) {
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
        { ticket: "MS-45", titulo, tela, estado, tema, largura },
        { style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function abrirPerfil(page: Page) {
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  return page.getByRole("dialog", { name: "Editar perfil" });
}

const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("perfil e projeto, com e sem armazenamento", async ({ browser, browserName, casca }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  test.setTimeout(240_000);
  const acesso = await criarConta();
  const tamanho = { width: 1440, height: 900 };
  const ligado = await browser.newContext({
    baseURL: comArmazenamento?.origem ?? "",
    viewport: tamanho,
  });
  const desligado = await browser.newContext({
    baseURL: semArmazenamento?.origem ?? "",
    viewport: tamanho,
  });
  try {
    const page = await ligado.newPage();
    await entrar(page, acesso);
    let janela = await abrirPerfil(page);
    await janela.getByRole("button", { name: "Alterar foto" }).click();
    await janela
      .getByLabel("Escolher uma imagem JPEG ou PNG")
      .setInputFiles(await desenhar(page, 800, 800));
    await janela.getByRole("button", { name: "Usar esta foto" }).click();
    await expect(janela.locator(".conta-avatar img")).toHaveAttribute("src", /^data:image\//);
    await capturar(page, "Editar perfil", "perfil", "com-armazenamento");
    await janela.getByRole("button", { name: "Cancelar" }).click();

    await page.getByRole("link", { name: "Projetos", exact: true }).click();
    await botao(page, "Novo projeto").click();
    const criacao = page.getByRole("dialog", { name: "Novo projeto" });
    await criacao.getByLabel("Nome do projeto").fill("Projeto de ensaio");
    await criacao.getByRole("button", { name: "Salvar" }).click();
    await botao(page, "Escolher capa").click();
    const recorte = page.getByRole("dialog", { name: "Capa do projeto" });
    await recorte
      .getByLabel("Escolher imagem JPEG ou PNG")
      .setInputFiles(await desenhar(page, 1600, 900));
    await expect(recorte.getByRole("img", { name: "Prévia do recorte" })).toBeVisible();
    await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
    await expect(recorte).toBeHidden({ timeout: 30_000 });
    await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
    await capturar(page, "Projeto com capa", "projeto", "com-armazenamento");
    const { pathname, search } = new URL(page.url());

    const outra = await desligado.newPage();
    await entrar(outra, acesso);
    await outra.goto(`${pathname}${search}`);
    await expect(botao(outra, "Remover capa")).toBeVisible();
    await expect(botao(outra, "Escolher capa")).toHaveCount(0);
    await capturar(outra, "Projeto com capa", "projeto", "sem-armazenamento");
    janela = await abrirPerfil(outra);
    await expect(janela.getByRole("button", { name: "Remover foto" })).toBeVisible();
    await expect(janela.getByRole("button", { name: "Alterar foto" })).toHaveCount(0);
    await capturar(outra, "Editar perfil", "perfil", "sem-armazenamento");
  } finally {
    await ligado.close();
    await desligado.close();
  }
});
