import { expect, test } from "@playwright/test";

const porNome = (nomes: string[]) =>
  Object.entries(Object.groupBy(nomes, (nome) => nome))
    .map(([nome, vezes]) => `${nome} ${vezes?.length}`)
    .join(", ");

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
  const repouso = await page.evaluate(() => ({
    pedidos: [...window.ponteSimulada.pedidosDeRede],
    consultas: [...window.ponteSimulada.consultas].sort(),
    precisaRenovar: window.ponteSimulada.precisaRenovar(),
  }));
  console.log(JSON.stringify({percurso:await page.evaluate(()=>window.ponteSimulada.percurso),pedidos:repouso.pedidos}));
  // O total por nome vem primeiro: o relatório corta a mensagem longa.
  expect(
    repouso.pedidos.length,
    `${porNome(repouso.consultas)} | ${porNome(repouso.pedidos)}`,
  ).toBeLessThanOrEqual(12);
  // A renovação só sai junto de uma leitura.
  for (const [indice, pedido] of repouso.pedidos.entries())
    if (pedido === "renovacao")
      expect(repouso.pedidos[indice + 1]).toMatch(/motorReceber|consultar/);

  // Uma renovação só é necessária se o acesso estiver próximo de vencer ao voltar a usar.
  const renovacoesAntes = repouso.pedidos.filter((pedido) => pedido === "renovacao").length;
  if (renovacoesAntes === 0) expect(repouso.precisaRenovar).toBe(true);
  const leiturasAntes = repouso.pedidos.filter((pedido) => pedido === "motorReceber").length;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.ponteSimulada.pedidosDeRede.filter((pedido) => pedido === "motorReceber").length,
      ),
    )
    .toBeGreaterThan(leiturasAntes);
  const depois = await page.evaluate(() => window.ponteSimulada.pedidosDeRede);
  if (repouso.precisaRenovar) {
    expect(depois.filter((pedido) => pedido === "renovacao")).toHaveLength(renovacoesAntes + 1);
  }

  // Quem acorda o Mac também lê na hora, sem esperar o repouso.
  const antesDeAcordar = depois.filter((pedido) => pedido === "motorReceber").length;
  await page.evaluate(() => window.dispatchEvent(new Event("casca:acordou")));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.ponteSimulada.pedidosDeRede.filter((pedido) => pedido === "motorReceber").length,
      ),
    )
    .toBeGreaterThan(antesDeAcordar);
});

test("depois de oito horas sem rede a cópia segue visível e o primeiro uso conectado renova", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-03-16T14:00:00.000Z") });
  await page.goto("/?semInternet=sim&validade=sim&hora=2026-03-16T14:00:00.000Z");
  const tarefa = page.locator(".tarefas-de-hoje").getByText("Tarefa guardada neste Mac");
  await expect(tarefa).toBeVisible();
  await page.clock.fastForward(8 * 60 * 60_000);
  expect(await page.evaluate(() => window.ponteSimulada.precisaRenovar())).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(tarefa).toBeVisible();
  expect(await page.evaluate(() => window.ponteSimulada.pedidosDeRede)).not.toContain("renovacao");
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect
    .poll(() =>
      page.evaluate(
        () => window.ponteSimulada.pedidosDeRede.filter((pedido) => pedido === "renovacao").length,
      ),
    )
    .toBe(1);
  await expect(page.getByText("Disponível sem internet", { exact: true })).toHaveCount(0);
});
