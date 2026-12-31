import { expect, test } from "@playwright/test";

test("o primeiro menu sem internet já usa a escolha da cópia do Mac", async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "menu-da-copia",
      JSON.stringify({
        format: "borda",
        menu_shortcuts: ["painel"],
        collapsed_groups: [],
        summaries: false,
      }),
    );
    const observar = new MutationObserver(() => {
      const menu = document.querySelector(".navegador");
      if (!menu) return;
      document.documentElement.dataset.primeiroMenu = menu.getAttribute("data-formato") ?? "";
      observar.disconnect();
    });
    observar.observe(document, { childList: true, subtree: true });
  });
  await page.goto("/?semInternet=sim&validade=sim&hora=2026-03-16T14:00:00.000Z");
  await expect(
    page.locator(".tarefas-de-hoje").getByText("Tarefa guardada neste Mac"),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-primeiro-menu", "borda");
  const abrir = page.getByRole("button", { name: "Abrir menu", exact: true });
  await abrir.press("Enter");
  await expect(page.getByRole("textbox", { name: "Ir para uma área" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(abrir).toBeFocused();
});
