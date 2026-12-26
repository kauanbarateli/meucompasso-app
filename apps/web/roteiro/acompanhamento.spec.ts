import { expect, test } from "./casca.ts";

test("o bloco real avisa após três segundos e aceita a resposta tardia", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A leitura lenta é programada na porta sintética.");
  await page.addInitScript(() => sessionStorage.setItem("atraso", "5500"));
  await app.abrir();
  await expect.poll(() => page.evaluate(() => window.memoria.consultas)).toBeGreaterThan(0);
  const inicio = Date.now();
  const aviso = page.getByRole("status").filter({ hasText: "Ainda carregando." });
  await expect(aviso).toHaveCount(0);
  await expect(aviso).toBeVisible({ timeout: 4500 });
  const espera = Date.now() - inicio;
  expect(espera).toBeGreaterThanOrEqual(2700);
  expect(espera).toBeLessThan(4500);
  await expect(aviso.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible({ timeout: 5000 });
  await expect(aviso).toHaveCount(0);
  await expect(page.getByText(/^Atualizado às \d{2}:\d{2}$/)).toBeVisible();
});
