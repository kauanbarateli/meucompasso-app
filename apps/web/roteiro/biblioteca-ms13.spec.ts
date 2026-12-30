// capturas: MS-13-V2 --project=memoria
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const botao = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const diretorio = fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url));

test.beforeEach(async ({ page, app }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await botao(page, "Abrir menu").click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await expect(page.getByText("Adicione um livro para acompanhar sua leitura.")).toBeVisible();
});

async function cadastrar(page: Page, titulo: string, autor: string, pagina?: number) {
  await botao(page, "Adicionar livro").first().click();
  const cadastro = page.getByRole("dialog", { name: "Adicionar livro" });
  await cadastro.getByLabel("Título").fill(titulo);
  await cadastro.getByLabel("Autor", { exact: true }).fill(autor);
  await cadastro.getByLabel("Total de páginas").fill("240");
  if (pagina !== undefined) await cadastro.getByLabel("Página atual").fill(String(pagina));
  await cadastro.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(cadastro).toHaveCount(0);
  await expect(page.locator(".biblioteca-livro-titulo")).toHaveText(titulo);
  await page.getByRole("button", { name: /^Dispensar: Livro adicionado/ }).click();
}

async function conferir(page: Page, tela: "biblioteca" | "livro") {
  const capas = page.locator(".biblioteca-impressao");
  await expect(capas).toHaveCount(tela === "biblioteca" ? 6 : 1);
  await expect(page.getByRole("list", { name: "Registros de leitura" })).toBeVisible();
  await expect(botao(page, "Buscar capa")).toHaveCount(0);
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    for (const largura of [1440, 390]) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo(0, 0);
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        largura,
      );
      const medidas = await capas.evaluateAll((elementos) =>
        elementos.map((elemento) => {
          const caixa = elemento.getBoundingClientRect();
          return { largura: caixa.width, altura: caixa.height, direita: caixa.right };
        }),
      );
      for (const capa of medidas) {
        expect(capa.largura).toBeGreaterThan(0);
        expect(capa.altura / capa.largura).toBeCloseTo(20 / 13, 2);
        expect(capa.direita).toBeLessThanOrEqual(largura);
      }
      await capturarParaAprovacao(
        page,
        {
          ticket: "MS-13",
          titulo: "Biblioteca",
          tela,
          estado: tela === "biblioteca" ? "estante" : "detalhes",
          tema,
          largura,
        },
        { diretorio, fullPage: true },
      );
    }
  }
}

test("a estante separa as leituras e devolve o foco ao livro escolhido", async ({ page }) => {
  test.setTimeout(90_000);
  await cadastrar(page, "Mar aberto", "Dora Prado");
  await cadastrar(page, "Cores da terra", "Luz Soares");
  await cadastrar(page, "A casa das marés", "Elisa Fontes");
  await cadastrar(page, "A cor da tarde", "Helena Maia");
  await cadastrar(page, "O ano azul", "Caio Neves", 40);
  await cadastrar(page, "O rio por perto", "Rui Amaral", 144);
  await expect(
    page.getByRole("list", { name: "Continue lendo" }).getByRole("listitem"),
  ).toHaveCount(2);
  await expect(
    page.getByRole("list", { name: "Próximos na estante" }).getByRole("listitem"),
  ).toHaveCount(4);
  await conferir(page, "biblioteca");
  const livro = botao(page, "O rio por perto");
  await livro.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Detalhes do livro" })).toBeFocused();
  await expect(page.getByText("Página 144 de 240", { exact: true })).toBeVisible();
  await conferir(page, "livro");
  await botao(page, "Biblioteca").click();
  await expect(livro).toBeFocused();
});

test("Voltar durante um registro protege os minutos e depois volta à estante", async ({ page }) => {
  await cadastrar(page, "Maré alta", "Rosa Lima", 40);
  const livro = botao(page, "Maré alta");
  await livro.click();
  const registrar = botao(page, "Registrar leitura");
  await expect(page.getByRole("heading", { name: "Detalhes do livro" })).toBeVisible();
  await registrar.click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  const minutos = janela.getByLabel("Minutos lidos");
  await minutos.fill("27");
  await page.evaluate(() => history.back());
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(minutos).toHaveValue("27");
  await expect(minutos).toBeFocused();
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(janela).toHaveCount(0);
  await expect(registrar).toBeFocused();
  await expect(page.getByText("27 min de leitura", { exact: true })).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(livro).toBeFocused();
});

test("excluir o livro aberto mostra o outro, desfazer não reabre a ficha", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "next", "A memória só permite excluir filmes e séries.");
  await cadastrar(page, "Ilhas do sul", "Luz Torres", 32);
  await cadastrar(page, "Mapa da chuva", "Rui Moura", 77);
  await botao(page, "Mapa da chuva").click();
  await expect(page.getByRole("heading", { name: "Detalhes do livro" })).toBeVisible();
  await botao(page, "Editar Mapa da chuva").click();
  await page
    .getByRole("dialog", { name: "Editar obra" })
    .getByRole("button", { name: "Excluir obra" })
    .click();
  const excluir = page.getByRole("dialog", { name: "Excluir obra" });
  await excluir.getByRole("button", { name: "Excluir obra" }).click();
  await expect(excluir).toHaveCount(0);
  await expect(page.locator(".biblioteca-livro-titulo")).toHaveText("Ilhas do sul");
  await expect(botao(page, "Adicionar livro")).toBeFocused();
  await botao(page, "Desfazer").click();
  await expect(botao(page, "Mapa da chuva")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Detalhes do livro" })).toHaveCount(0);
});
