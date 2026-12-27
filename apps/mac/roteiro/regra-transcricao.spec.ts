import { expect, test } from "@playwright/test";

test("o Mac pede escolha explícita para envio pelo calendário", async ({ page }) => {
  await page.goto("/ajustes/timbro");
  const secao = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Timbro", exact: true }) })
    .last();
  await expect(secao.getByText("Envio automático desligado")).toBeVisible();
  await secao.getByRole("button", { name: "Autorizar envio automático" }).click();
  await expect(secao.getByText("Envio automático autorizado")).toBeVisible();
  await secao.getByRole("button", { name: "Desligar envio automático" }).click();
  await expect(secao.getByText("Envio automático desligado")).toBeVisible();
});
