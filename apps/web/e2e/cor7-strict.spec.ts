import { expect, test } from "@playwright/test";

test("COR7 · aviso já presente ao montar em StrictMode é anunciado", async ({ page }, info) => {
  test.skip(
    info.project.name !== "vite-dev",
    "StrictMode precisa da compilação de desenvolvimento do React.",
  );
  await page.goto("");
  await page.getByRole("button", { name: "Montar avisos de teste" }).click();
  const regiao = page.getByRole("region", { name: "Avisos de montagem" });
  await expect(regiao.getByRole("status", { name: "Anúncios de avisos" })).toHaveText(
    "Aviso inicial.",
  );
});
