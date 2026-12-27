import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Todo botão e campo de texto visível recebe o próprio clique: nada fica por cima dele. Mede no
 * alto, no meio e no pé, porque um bloco que transborda cobre só uma parte.
 */
export async function esperarBotoesLivres(area: Locator) {
  const cobertos = await area.evaluate((raiz) => {
    const achados: string[] = [];
    for (const alvo of raiz.querySelectorAll<HTMLElement>("button, textarea")) {
      if (!alvo.checkVisibility({ visibilityProperty: true }) || alvo.closest("[inert]")) continue;
      alvo.scrollIntoView({ block: "center", inline: "nearest" });
      const caixa = alvo.getBoundingClientRect();
      const meio = caixa.left + caixa.width / 2;
      for (const y of [caixa.top + 3, caixa.top + caixa.height / 2, caixa.bottom - 3]) {
        const noPonto = document.elementFromPoint(meio, y);
        if (noPonto && alvo.contains(noPonto)) continue;
        const nome = alvo.getAttribute("aria-label") ?? alvo.textContent?.trim();
        achados.push(`"${nome}" coberto por "${noPonto?.textContent?.trim().slice(0, 60)}"`);
        break;
      }
    }
    return achados;
  });
  expect(cobertos).toEqual([]);
}

/** A mesma medida em 1440 e 320, no claro e no Grafite. Devolve a tela como estava. */
export async function esperarBotoesLivresNasVariantes(page: Page, area: Locator) {
  const antes = page.viewportSize();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await esperarBotoesLivres(area);
    }
  }
  await page.emulateMedia({ colorScheme: null });
  if (antes) await page.setViewportSize(antes);
}

/** Em tela estreita, nenhuma ação do pé encosta na borda da janela (21-6646, 26-2564). */
export async function esperarAcoesRecuadas(janela: Locator) {
  const naBorda = await janela.evaluate((dialogo) => {
    const caixa = dialogo.getBoundingClientRect();
    const acoes = dialogo.querySelectorAll<HTMLElement>(
      ".dialogo-rodape .botao, .assistente-acoes .botao",
    );
    return [...acoes].flatMap((acao) => {
      if (!acao.checkVisibility({ visibilityProperty: true })) return [];
      const { left, right } = acao.getBoundingClientRect();
      const sobra = [Math.round(left - caixa.left), Math.round(caixa.right - right)];
      return Math.min(...sobra) >= 16 ? [] : [`"${acao.textContent?.trim()}" ${sobra.join("/")}`];
    });
  });
  expect(naBorda).toEqual([]);
}
