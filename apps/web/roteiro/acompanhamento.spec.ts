import { expect, test } from "./casca.ts";

test("o bloco real avisa após três segundos e aceita a resposta tardia", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A leitura lenta é programada na porta sintética.");
  await page.addInitScript(() => sessionStorage.setItem("atraso", "5500"));
  await app.abrir();
  const bloco = (nome: string) =>
    page.locator(".bloco-registrado").filter({
      has: page.getByRole("heading", { name: nome, exact: true }),
    });
  const avisoDoBloco = (nome: string) =>
    bloco(nome).getByRole("status").filter({ hasText: "Ainda carregando." });
  const tarefas = bloco("Tarefas de hoje");
  await expect
    .poll(() => page.evaluate(() => window.memoria.consultasPorNome.tarefasDeHoje ?? 0))
    .toBeGreaterThan(0);
  const inicio = Date.now();
  const aviso = avisoDoBloco("Tarefas de hoje");
  await expect(aviso).toHaveCount(0);
  await expect(aviso).toBeVisible({ timeout: 4500 });
  const espera = Date.now() - inicio;
  expect(espera).toBeGreaterThanOrEqual(2700);
  expect(espera).toBeLessThan(4500);
  await expect(aviso.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  for (const nome of ["Tarefas de hoje", "Drive", "Leitura atual"])
    await expect(avisoDoBloco(nome)).toHaveCount(1);
  await expect(tarefas.getByText("Nenhuma tarefa para hoje.")).toBeVisible({ timeout: 5000 });
  await expect(aviso).toHaveCount(0);
  await expect(tarefas.getByText(/^Atualizado às \d{2}:\d{2}$/)).toBeVisible();
});
