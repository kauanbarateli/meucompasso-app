import { lerProduto } from "@app/base/produto";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { COMANDOS } from "./envios.ts";

const preferencias = (page: Page) => page.locator("#ajustes-menu");
const abrir = (page: Page) => page.getByRole("button", { name: "Abrir menu", exact: true });
const menu = (page: Page) => page.locator(".navegador");
const formatos = [
  ["indice", "Índice"],
  ["veleiro", "Veleiro"],
  ["borda", "Borda"],
  ["capsula", "Cápsula"],
] as const;

async function escolher(page: Page, nome: string) {
  const opcao = preferencias(page).getByRole("radio", { name: nome });
  await opcao.check();
  await expect(opcao).toBeChecked();
  await expect(preferencias(page).locator("fieldset")).toHaveAttribute("aria-busy", "false");
  await expect(preferencias(page).getByRole("status")).toBeEmpty();
}

test("a escolha muda o menu na hora, sem valores privados, e sobrevive à recarga", async ({
  page,
  app,
  casca,
}, info) => {
  await app.abrir();
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
  const product = lerProduto();
  const image = menu(page).getByRole("img", { name: product.nome, exact: true });
  await page.getByRole("link", { name: /Minha conta/i }).click();
  await page.locator('a[href="/ajustes/menu"]').click();
  for (const [codigo, nome] of formatos) {
    await escolher(page, nome);
    await expect(menu(page)).toHaveAttribute("data-formato", codigo);
    const path = codigo === "indice" ? product.marca.assinatura : product.marca.icone;
    if (!path) throw new Error(`Marca ausente em ${nome}.`);
    const src = path.replace(/^\.\//, "/");
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("src", src);
    await expect(image).toHaveCSS("filter", "none");
    await image.evaluate((img: HTMLImageElement) => img.decode());
    if (codigo !== "indice") {
      await abrir(page).press("Enter");
      await expect(menu(page).getByRole("textbox")).toBeFocused();
      await expect(image).toHaveAttribute("src", src);
    }
    const destinos = menu(page).getByRole("navigation");
    for (const titulo of ["Finanças", "Cofre"]) {
      const link = destinos.getByRole("link", { name: titulo });
      if (titulo === "Finanças" || (await link.count())) await expect(link).toHaveText(titulo);
    }
    if (codigo !== "indice") {
      await page.keyboard.press("Escape");
      await expect(abrir(page)).toBeFocused();
    }
  }
  await escolher(page, "Borda");
  const primeiraPintura = casca === "next" || info.project.name.startsWith("mac-");
  if (primeiraPintura)
    await page.addInitScript(() => {
      const observar = new MutationObserver(() => {
        const menu = document.querySelector(".navegador");
        if (!menu) return;
        document.documentElement.dataset.primeiroMenu = menu.getAttribute("data-formato") ?? "";
        observar.disconnect();
      });
      observar.observe(document, { childList: true, subtree: true });
    });
  await page.reload();
  if (primeiraPintura)
    await expect(page.locator("html")).toHaveAttribute("data-primeiro-menu", "borda");
  await expect(menu(page)).toHaveAttribute("data-formato", "borda");
  await abrir(page).click();
  const filtro = menu(page).getByRole("textbox");
  await filtro.fill("habitos");
  await page.keyboard.press("ArrowDown");
  await expect(menu(page).getByRole("link", { name: "Hábitos" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/habitos/);
  await expect(abrir(page)).toHaveAttribute("aria-expanded", "false");
});

test("falha ao fixar fica visível mesmo depois que o painel fecha", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A falha é simulada no envio ao serviço.");
  await app.abrir();
  await abrir(page).click();
  await page.route(COMANDOS, (rota) => rota.abort("connectionfailed"), { times: 1 });
  await menu(page).getByRole("button", { name: "Fixar menu", exact: true }).click();
  const aviso = menu(page).getByRole("alert");
  await expect(aviso).toContainText("Não foi possível salvar o menu");
  await expect(menu(page)).toHaveAttribute("data-completo", "false");
  await expect(aviso).toBeInViewport({ ratio: 1 });
  await menu(page).getByRole("button", { name: "Fechar aviso do menu" }).click();
  await expect(aviso).toHaveCount(0);
  await expect(abrir(page)).toBeFocused();
});

test("o assistente e o Capturar recebem clique no Painel estreito", async ({ page, app }) => {
  await app.abrir();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator(".navegador-captura button").click({ trial: true });
    await page.locator(".assistente-flutuante").click({ trial: true });
  }
});

test("a busca pelo teclado preserva a área focada e o painel aberto", async ({ page, app }) => {
  await app.abrir();
  await abrir(page).press("Enter");
  const filtro = menu(page).getByRole("textbox");
  await expect(filtro).toBeFocused();
  const botao = page.locator(".menu-busca .busca-botao");
  await expect(botao).toHaveAttribute("aria-keyshortcuts", /^(Meta|Control)\+K$/);
  const atalho = await botao.getAttribute("aria-keyshortcuts");
  await page.keyboard.press(atalho === "Meta+K" ? "Meta+k" : "Control+k");
  await expect(page.getByRole("combobox", { name: "Buscar no aplicativo" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(filtro).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(abrir(page)).toBeFocused();
});

test("atalhos, ordem, grupos e resumos voltam ao padrão", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/i }).click();
  await page.locator('a[href="/ajustes/menu"]').click();
  const secao = preferencias(page);
  const acao = (name: string) => secao.getByRole("button", { name, exact: true }).click();
  await acao("Editar");
  await acao("Remover Agenda");
  await acao("Adicionar Biblioteca");
  await acao("Subir Biblioteca");
  await acao("Subir Biblioteca");
  await acao("Concluir");
  await expect(menu(page).getByRole("link").nth(2)).toHaveText("Biblioteca");
  await expect(secao.locator("fieldset")).toHaveAttribute("aria-busy", "false");
  await secao.getByRole("checkbox").uncheck();
  await expect(secao.locator("fieldset")).toHaveAttribute("aria-busy", "false");
  await escolher(page, "Índice");
  const grupo = menu(page).getByRole("button", { name: "Trabalho" });
  await grupo.click();
  await expect(grupo).toHaveAttribute("aria-expanded", "false");
  await expect(menu(page).getByRole("link", { name: "Projetos" })).toHaveCount(0);
  await expect(secao.locator("fieldset")).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(grupo).toHaveAttribute("aria-expanded", "false");
  await expect(secao.getByRole("checkbox")).not.toBeChecked();
  await acao("Restaurar padrão");
  await expect(menu(page)).toHaveAttribute("data-formato", "capsula");
  await expect(menu(page).getByRole("link").nth(2)).toHaveText("Agenda");
  await expect(secao.getByRole("checkbox")).toBeChecked();
});

for (const tema of ["light", "dark"] as const) {
  test(`os quatro menus cabem de 320 a 1660 px em ${tema}`, async ({ page, app }, info) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    await page.getByRole("link", { name: /Minha conta/i }).click();
    await page.locator('a[href="/ajustes/menu"]').click();
    const image = menu(page).getByRole("img", { name: lerProduto().nome, exact: true });
    const conferirMarca = async () => {
      await image.evaluate((img: HTMLImageElement) => img.decode());
      await expect(image).toBeInViewport({ ratio: 1 });
    };
    const pasta = process.env.CAPTURAS_MENU;
    const foto = async (id: string) => {
      if (!pasta) return;
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await page.screenshot({
        path: `${pasta}/${info.project.name}-${tema}-${id}.png`,
        animations: "disabled",
      });
    };
    await page.evaluate(
      (t) => document.documentElement.setAttribute("data-mc-theme", t),
      tema === "light" ? "claro" : "grafite",
    );
    for (const [codigo, nome] of formatos) {
      await escolher(page, nome);
      for (const width of [320, 390, 719, 768, 1000, 1001, 1200, 1440, 1660]) {
        await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
        await expect(menu(page)).toHaveAttribute(
          "data-completo",
          String(codigo === "indice" && width > 1000),
        );
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
        const caixa = await page.locator("aside.menu").boundingBox();
        expect(caixa?.x).toBeGreaterThanOrEqual(0);
        expect((caixa?.x ?? 0) + (caixa?.width ?? 0)).toBeLessThanOrEqual(width);
        if (width <= 1000) expect(caixa?.y).toBeGreaterThan(600);
        if (width === 390 || width === 768 || width === 1440) {
          await preferencias(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
          await conferirMarca();
          await foto(`${codigo}-${width}`);
          if (width <= 1000 || codigo !== "indice") {
            await abrir(page).press("Enter");
            await expect(menu(page).getByRole("textbox")).toBeFocused();
            await conferirMarca();
            await foto(`${codigo}-${width}-aberto`);
            await page.keyboard.press("Escape");
            await expect(abrir(page)).toBeFocused();
          }
        }
        if (width === 320) {
          await conferirMarca();
          await abrir(page).click();
          await expect(menu(page).getByRole("textbox")).toBeVisible();
          await conferirMarca();
          await expect(
            menu(page).getByRole("link", { name: "Ajustes", exact: true }),
          ).toBeVisible();
          await expect
            .poll(() => menu(page).evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBe(0);
          await page.evaluate(() =>
            document.documentElement.setAttribute("data-mc-sem-transparencia", ""),
          );
          await expect(page.locator("aside.menu")).toHaveCSS("background-image", "none");
          await expect(page.locator("aside.menu")).toHaveCSS("background-color", /^rgb\(/);
          await expect(menu(page).getByRole("link").first()).toHaveCSS("transition-duration", "0s");
          await foto(`${codigo}-320-solido`);
          await page.evaluate(() =>
            document.documentElement.removeAttribute("data-mc-sem-transparencia"),
          );
          await page.keyboard.press("Escape");
          await expect(abrir(page)).toBeFocused();
        }
      }
    }
  });
}
