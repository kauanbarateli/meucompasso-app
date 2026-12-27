/**
 * Quem usa o teclado não perde o lugar: em cada tela fora do Painel, o foco está no título
 * dela, à vista nos dois temas.
 */
import { expect, type Page, test } from "@playwright/test";

/** O elemento com foco, e se o contorno dele aparece. */
const foco = (page: Page) =>
  page.evaluate(() => {
    const atual = document.activeElement as HTMLElement;
    const { outlineStyle, outlineWidth } = getComputedStyle(atual);
    return {
      texto: atual.textContent,
      marcado: atual.tagName,
      aVista: outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0,
    };
  });

const noTitulo = async (page: Page, titulo: string) => {
  await expect(page.getByRole("heading", { name: titulo, exact: true })).toBeFocused();
  expect(await foco(page)).toEqual({ texto: titulo, marcado: "H3", aVista: true });
};

/** O caminho até a ação é o do teclado: é o que liga o contorno. */
async function pressionar(page: Page, nome: string) {
  const botao = page.getByRole("button", { name: nome, exact: true });
  await botao.focus();
  await page.keyboard.press("Enter");
}

for (const tema of ["claro", "grafite"]) {
  test.describe(`foco no tema ${tema}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript((valor) => {
        const marcar = () => {
          document.documentElement.dataset.mcTheme = valor;
        };
        if (document.documentElement) marcar();
        else document.addEventListener("DOMContentLoaded", marcar, { once: true });
      }, tema);
    });

    test("entrar, esperar o navegador e cancelar", async ({ page }) => {
      await page.goto("/?acesso=entrada");
      await noTitulo(page, "Entre na sua conta");

      await pressionar(page, "Entrar");
      await noTitulo(page, "Continue no navegador");

      // Dali o Tab chega às ações da própria tela.
      await page.keyboard.press("Alt+Tab");
      expect((await foco(page)).marcado).toBe("BUTTON");

      await pressionar(page, "Cancelar");
      await noTitulo(page, "Entre na sua conta");
    });

    test("pausado, sem endereço e acesso fechado no Chaveiro", async ({ page }) => {
      await page.goto("/?acesso=pausado");
      await noTitulo(page, "Pausado até entrar de novo");

      await page.goto("/?acesso=indisponivel");
      await noTitulo(page, "Entrada ainda não disponível");

      await page.goto("/?acesso=trancado");
      await noTitulo(page, "O acesso guardado não abriu");
    });

    test("texto novo para aceitar", async ({ page }) => {
      await page.goto("/?acesso=conectado&aceite=pendente");
      await noTitulo(page, "Há um texto novo para aceitar");
    });

    test("sessão recusada leva o foco para a cobertura", async ({ page }) => {
      await page.goto("/");
      // Com a primeira leitura em voo, a sessão derrubada não provoca leitura nova.
      await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
      await page.evaluate(() => {
        window.ponteSimulada.semSessao = true;
        window.dispatchEvent(new Event("focus"));
      });
      await expect(page.getByRole("button", { name: "Entrar de novo" })).toBeFocused();
    });
  });
}
