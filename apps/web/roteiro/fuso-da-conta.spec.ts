/** Os cenários de tela de MC14-02: trocar o fuso, e a sugestão pelo fuso do aparelho. */
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { expect, test } from "./casca.ts";

const janela = (page: Page) => page.getByRole("dialog", { name: "Trocar o fuso horário" });
const linha = (page: Page, rotulo: string) =>
  page.getByRole("button", { name: `Fuso horário: ${rotulo}. Trocar`, exact: true });
const sugestao = (page: Page) => page.getByRole("complementary", { name: "Sugestão de fuso" });
const irParaAjustes = (page: Page) => page.getByRole("link", { name: /Minha conta/ }).click();

test.describe("aparelho no fuso da conta", () => {
  test.use({ timezoneId: "America/Sao_Paulo" });

  test("trocar pela linha, buscando sem acento e escolhendo pelo teclado", async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "memoria", "A conta sintética vive na porta em memória.");
    await app.abrir();
    await expect(sugestao(page)).toHaveCount(0);
    await irParaAjustes(page);
    const atual = linha(page, "São Paulo (UTC−3)");
    await atual.click();

    const busca = janela(page).getByLabel("Cidade");
    const salvar = janela(page).getByRole("button", { name: "Usar este fuso" });
    await expect(salvar).toBeDisabled();
    await busca.fill("toquio");
    await busca.press("Tab");
    await page.keyboard.press("Space");
    await expect(janela(page).getByRole("radio", { name: "Tóquio (UTC+9)" })).toBeChecked();
    await expect(janela(page)).toContainText("Agora em São Paulo (UTC−3)");
    await expect(janela(page)).toContainText("Agora em Tóquio (UTC+9)");
    await expect(janela(page)).toContainText("um prazo às 17h continua às 17h");
    await auditarPagina(page);

    await salvar.click();
    await expect(janela(page)).toHaveCount(0);
    await expect(linha(page, "Tóquio (UTC+9)")).toBeVisible();
  });

  test("cancelar e o voltar do navegador fecham sem mudar nada", async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "A conta sintética vive na porta em memória.");
    await app.abrir();
    await irParaAjustes(page);
    const atual = linha(page, "São Paulo (UTC−3)");
    await atual.click();
    await janela(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(janela(page)).toHaveCount(0);
    await expect(atual).toBeFocused();
    await atual.click();
    await page.goBack();
    await expect(janela(page)).toHaveCount(0);
    await expect(atual).toBeVisible();
  });
});

test.describe("aparelho em outro fuso", () => {
  test.use({ timezoneId: "Europe/Lisbon" });

  test("Agora não fica na conta, no Painel e em Ajustes", async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "A conta sintética vive na porta em memória.");
    await app.abrir();
    await expect(sugestao(page)).toContainText("Este aparelho está em Lisboa");
    await auditarPagina(page);
    await sugestao(page).getByRole("button", { name: "Agora não" }).click();
    await expect(sugestao(page)).toHaveCount(0);
    await irParaAjustes(page);
    await expect(linha(page, "São Paulo (UTC−3)")).toBeVisible();
    await expect(sugestao(page)).toHaveCount(0);
  });

  test("no Painel, a sugestão tem a mesma margem do aviso de e-mail", async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "memoria", "A conta sintética vive na porta em memória.");
    await app.abrir();
    const email = page.getByRole("region", { name: "E-mail não confirmado" });
    await expect(email).toBeVisible();
    await expect(sugestao(page)).toBeVisible();
    for (const largura of [1440, 768, 320]) {
      await page.setViewportSize({ width: largura, height: 900 });
      const [doEmail, daSugestao] = await Promise.all(
        [email, sugestao(page)].map(async (aviso) => {
          const caixa = await aviso.boundingBox();
          if (!caixa) throw new Error("Aviso sem caixa.");
          return { x: caixa.x, width: caixa.width };
        }),
      );
      expect(daSugestao, `${largura} px`).toEqual(doEmail);
    }
  });

  test("Trocar abre com o fuso do aparelho escolhido", async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "A conta sintética vive na porta em memória.");
    await app.abrir();
    await sugestao(page).getByRole("button", { name: "Trocar" }).click();
    await expect(janela(page).getByRole("radio", { name: /^Lisboa/ })).toBeChecked();
    await janela(page).getByRole("button", { name: "Usar este fuso" }).click();
    await expect(janela(page)).toHaveCount(0);
    await expect(sugestao(page)).toHaveCount(0);
  });
});
