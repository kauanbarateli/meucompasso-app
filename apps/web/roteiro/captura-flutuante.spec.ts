/** O Capturar flutuante não cobre a última ação de tela nenhuma, rolada até o fim. */
import type { ElementHandle, Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const rolarAteOFim = (page: Page) =>
  page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    // Em janelas pequenas, Ajustes rola dentro do conteúdo, acima da Cápsula.
    const conteudo = document.querySelector("main");
    conteudo?.scrollTo(0, conteudo.scrollHeight);
  });

/** A ação mais baixa da tela, e a mais à direita entre as da mesma altura: a que o botão alcança. */
async function ultimaAcao(page: Page) {
  const achada = await page.evaluateHandle(() => {
    const caixa = (um: Element) => um.getBoundingClientRect();
    const acoes = [
      ...document.querySelectorAll<HTMLElement>(
        "main :is(a[href], button, summary, input, select, textarea)",
      ),
    ].filter(
      (um) =>
        um.checkVisibility({ visibilityProperty: true }) &&
        !um.matches(":disabled") &&
        caixa(um).width > 1 &&
        caixa(um).height > 1,
    );
    return acoes.sort(
      (a, b) => caixa(b).bottom - caixa(a).bottom || caixa(b).right - caixa(a).right,
    )[0];
  });
  return achada.asElement();
}

/** Com a tela rolada até o fim, nada está por cima da ação, e o clique entra. */
async function clicarNoFim(page: Page, acao: ElementHandle | null, onde: string) {
  if (!acao) throw new Error(`${onde}: tela sem ação.`);
  await rolarAteOFim(page);
  const porCima = await acao.evaluate((um) => {
    const elemento = um as HTMLElement;
    // Com muito texto depois dela, o fim da tela a deixa acima da janela.
    if (elemento.getBoundingClientRect().top < 0) elemento.scrollIntoView({ block: "center" });
    const { left, right, top, bottom } = elemento.getBoundingClientRect();
    const pontos = [
      [(left + right) / 2, (top + bottom) / 2],
      [right - 8, bottom - 8],
    ] as const;
    const dela = elemento.closest("label") ?? elemento;
    return pontos
      .map(([x, y]) => document.elementFromPoint(x, y))
      .filter((alvo) => !dela.contains(alvo))
      .map((alvo) => alvo?.outerHTML.slice(0, 120) ?? "fora da janela");
  });
  expect(porCima, onde).toEqual([]);
  await acao.click({ timeout: 5_000 });
}

for (const [largura, altura] of [
  [320, 568],
  [768, 600],
  [1440, 900],
] as const) {
  test(`no fim de cada tela, a última ação fica livre do Capturar em ${largura}px`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "O Drive usa a sessão da casca web.");
    test.slow();
    await page.setViewportSize({ width: largura, height: altura });
    await app.abrir();
    const abrir = async (caminho: string) => {
      await page.goto(caminho);
      await page.waitForLoadState("networkidle");
      await expect(page.getByText(/^Carregando/)).toHaveCount(0);
      // Na Cápsula até 1000 px, Capturar faz parte da barra. A última ação
      // continua tendo de receber o clique em todos os pontos de prova.
      const flutuante = page.locator(".captura-flutuante");
      const barra = page.locator(".navegador-captura button");
      await expect(largura <= 1000 ? barra : flutuante).toBeVisible();
      await expect(largura <= 1000 ? flutuante : barra).toBeHidden();
    };

    await abrir("/drive");
    await page.getByRole("button", { name: "Nova pasta", exact: true }).click();
    const nova = page.getByRole("dialog", { name: "Nova pasta" });
    await nova.getByRole("textbox", { name: "Nome" }).fill("Pasta do fim");
    await nova.getByRole("button", { name: "Criar pasta" }).click();
    await expect(nova).toBeHidden();
    // O primeiro clique abre o menu; o segundo é na opção de baixo dele.
    const acoes = page.getByLabel("Ações de Pasta do fim");
    await clicarNoFim(page, await acoes.elementHandle(), "Drive");
    const excluir = page.getByRole("button", { name: "Excluir", exact: true });
    await clicarNoFim(page, await excluir.elementHandle(), "Drive, menu aberto");
    await expect(page.getByRole("dialog", { name: "Excluir" })).toBeVisible();

    await abrir("/financas");
    await clicarNoFim(page, await ultimaAcao(page), "Finanças");

    await abrir("/ajustes");
    await clicarNoFim(page, await ultimaAcao(page), "Ajustes");
  });
}
