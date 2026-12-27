import { expect, test } from "@playwright/test";

// A renovação é simulada na ponte e a validade é conferida no teste nativo de acesso.
test("a casca e o motor em repouso contam as chamadas à ponte de rede por oito horas", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.clock.install({ time: new Date("2026-12-27T12:00:00.000Z") });
  await page.goto("/?consumo=sim&acesso=conectado");
  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.ponteSimulada.pedidosDeRede.includes("motorReceber")))
    .toBe(true);
  await page.clock.runFor(8 * 60 * 60_000);
  const pedidos = await page.evaluate(() => window.ponteSimulada.pedidosDeRede);
  expect(pedidos).toContain("renovacao");
  expect(pedidos.length, `Chamadas pela ponte: ${pedidos.join(", ")}`).toBeLessThanOrEqual(12);
});
