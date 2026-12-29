import type { Page } from "@playwright/test";

/**
 * O roteador da casca web reescreve o endereço quando o estado dele muda, o que acontece a qualquer
 * momento depois de uma navegação. Pedir a atualização faz isso na hora, sem depender de sorte.
 */
export async function atualizarRoteador(page: Page) {
  const resposta = page.waitForResponse((lida) => {
    const pedido = lida.request().headers();
    return pedido.rsc === "1" && !("next-router-prefetch" in pedido);
  });
  await page.evaluate(() => {
    (window as unknown as { next: { router: { refresh(): void } } }).next.router.refresh();
  });
  await (await resposta).finished();
  // A reescrita vem depois da resposta, numa atualização de baixa prioridade.
  await page.waitForTimeout(300);
}
