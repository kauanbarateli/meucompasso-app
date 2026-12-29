/** Conta o que o app do Mac pede ao abrir. A falha é de propósito: ela leva os números ao relatório. */
import { expect, test } from "@playwright/test";

const porNome = (nomes: string[]) =>
  Object.entries(Object.groupBy(nomes, (n) => n))
    .map(([n, v]) => `${n} ${v?.length}`)
    .join(", ");
for (const vez of [1, 2, 3]) {
  test(`pedidos na abertura ${vez}`, async ({ page }) => {
    await page.goto("/?consumo=sim&acesso=conectado");
    await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
    await expect(page.locator(".painel.panorama")).toBeVisible();
    await page.waitForTimeout(8_000);
    const p = await page.evaluate(() => {
      const { pedidosDeRede, consultas } = (
        window as unknown as { ponteSimulada: { pedidosDeRede: string[]; consultas: string[] } }
      ).ponteSimulada;
      return { pedidosDeRede: [...pedidosDeRede], consultas: [...consultas] };
    });
    throw new Error(
      `PEDIDOS ${p.pedidosDeRede.length}: ${porNome(p.pedidosDeRede)} | CONSULTAS ${p.consultas.length}: ${porNome(p.consultas)}`,
    );
  });
}
