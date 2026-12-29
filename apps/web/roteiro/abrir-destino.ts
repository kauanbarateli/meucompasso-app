import { expect, type Page } from "@playwright/test";

/** A Cápsula fechada só traz os atalhos. O restante exige abrir o menu,
 * inclusive no Mac, onde é preciso preservar a navegação sem recarregar. */
export async function abrirDestino(page: Page, caminho: string, nome?: string) {
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  const destino = page.locator(`#menu-destinos a[href="${caminho}"]`);
  if (nome) await expect(destino).toHaveAccessibleName(nome);
  await destino.click();
}
