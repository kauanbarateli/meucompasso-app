import type { Page } from "@playwright/test";

/**
 * Estilo de prova numa página que tem política de conteúdo. O `<style>` do `addStyleTag` não
 * leva o número do pedido e é barrado; a folha montada pelo próprio script não passa por ela, e
 * entra depois das folhas da página. Devolve quem a retira.
 */
export async function injetarEstilo(page: Page, regras: string) {
  const folha = await page.evaluateHandle((texto) => {
    const nova = new CSSStyleSheet();
    nova.replaceSync(texto);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, nova];
    return nova;
  }, regras);
  return () =>
    folha.evaluate((posta) => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((uma) => uma !== posta);
    });
}
