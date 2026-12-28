/**
 * Em cada tela fora do Painel o foco está no título dela, nos dois temas. O contorno aparece só
 * para quem usou o teclado.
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

/** As telas sem conta têm o título da moldura; as que cobrem o Painel, o do estado. */
const noTitulo = async (page: Page, titulo: string, aVista = false, marcado = "H1") => {
  await expect(page.getByRole("heading", { name: titulo, exact: true })).toBeFocused();
  expect(await foco(page)).toEqual({ texto: titulo, marcado, aVista });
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
      await noTitulo(page, "Que bom ter você aqui");

      await pressionar(page, "Entrar pelo navegador");
      await noTitulo(page, "Continue no navegador", true);

      // Dali o Tab chega às ações da própria tela.
      await page.keyboard.press("Alt+Tab");
      expect(await foco(page)).toMatchObject({ marcado: "BUTTON", aVista: true });

      await pressionar(page, "Cancelar");
      await noTitulo(page, "Que bom ter você aqui", true);
    });

    test("com o mouse o título não ganha contorno, e o Tab mostra o do botão", async ({ page }) => {
      await page.goto("/?acesso=entrada");
      await noTitulo(page, "Que bom ter você aqui");

      await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
      await noTitulo(page, "Continue no navegador");

      await page.keyboard.press("Alt+Tab");
      expect(await foco(page)).toMatchObject({ marcado: "BUTTON", aVista: true });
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
      await noTitulo(page, "Há um texto novo para aceitar", false, "H3");
    });

    for (const desmontar of [false, true]) {
      test(`a cobertura ${desmontar ? "não devolve foco à área desmontada" : "devolve o foco ao campo reservado"}`, async ({
        page,
      }) => {
        await page.goto("/");
        await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
        await page.evaluate(() => {
          const area = document.createElement("section");
          area.setAttribute("data-sem-retorno-de-foco", "");
          const campo = document.createElement("input");
          campo.id = "campo-reservado-sintetico";
          campo.value = "Rascunho sintético";
          area.append(campo);
          const destino = document.querySelector(".casca-conteudo");
          if (!destino) throw new Error("Casca ausente.");
          destino.append(area);
          (window as typeof window & { campoFraco?: WeakRef<HTMLInputElement> }).campoFraco =
            new WeakRef(campo);
          const original = HTMLDialogElement.prototype.showModal;
          HTMLDialogElement.prototype.showModal = function () {
            document.documentElement.dataset.modalComFocoReservado = String(
              Boolean(document.activeElement?.closest("[data-sem-retorno-de-foco]")),
            );
            return original.call(this);
          };
          campo.focus();
          window.ponteSimulada.semSessao = true;
          window.dispatchEvent(new Event("focus"));
        });
        await expect(page.getByRole("button", { name: "Entrar pelo navegador" })).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute(
          "data-modal-com-foco-reservado",
          "false",
        );
        if (desmontar)
          await page.evaluate(() => document.querySelector("[data-sem-retorno-de-foco]")?.remove());
        await page.evaluate(() => {
          window.ponteSimulada.semSessao = false;
        });
        await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
        await expect(page.getByRole("button", { name: "Entrar pelo navegador" })).toHaveCount(0);
        if (desmontar) {
          expect(
            await page.evaluate(
              () =>
                document.activeElement ===
                (
                  window as typeof window & { campoFraco?: WeakRef<HTMLInputElement> }
                ).campoFraco?.deref(),
            ),
          ).toBe(false);
        } else {
          await expect(page.locator("#campo-reservado-sintetico")).toBeFocused();
          await expect(page.locator("#campo-reservado-sintetico")).toHaveValue(
            "Rascunho sintético",
          );
        }
      });
    }

    test("sessão recusada leva o foco para a cobertura", async ({ page }) => {
      await page.goto("/");
      // Com a primeira leitura em voo, a sessão derrubada não provoca leitura nova.
      await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
      await page.evaluate(() => {
        window.ponteSimulada.semSessao = true;
        window.dispatchEvent(new Event("focus"));
      });
      await expect(page.getByText("A sessão acabou.")).toBeFocused();
    });
  });
}
