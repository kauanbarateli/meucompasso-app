// capturas: mc30-01ms72sited --project=next --data-de-hoje
import {
  abrirAparelhos,
  comando,
  conferirAparelhos,
  conferirRede,
  consulta,
  foto,
  larguras,
  simularAparelhos,
} from "./aparelhos.ts";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A ponte tem roteiro próprio no pacote do Mac.");

test("a conta nova abre o endereço direto sem listar o navegador", async ({ app, page }) => {
  await app.abrir();
  await page.goto("/ajustes/aparelhos");
  await expect(page.getByText("Nenhum aparelho conectado.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Desconectar/ })).toHaveCount(0);
});

for (const viewport of larguras) {
  for (const colorScheme of ["light", "dark"] as const) {
    const nome = `site-${colorScheme === "light" ? "claro" : "grafite"}-${viewport.width}`;
    test(`${nome} desconecta todos só depois da confirmação`, async ({ app, page }) => {
      const conta = simularAparelhos(false);
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await app.abrir();
      await page.route(`**/api/v1/consultas/${consulta}`, (rota) =>
        rota.fulfill({ json: { data: conta.listar() } }),
      );
      await page.route("**/api/v1/comandos", (rota) => {
        const pedido = rota.request().postDataJSON();
        if (pedido.command !== comando) return rota.fallback();
        return rota.fulfill({ json: { receipt: conta.enviar(pedido) } });
      });
      await page.setViewportSize(viewport);
      await page.goto("/ajustes");
      await expect(page.locator("#abrir-ajustes-aparelhos")).toBeVisible();
      await foto(page, `${nome}-ajustes`);
      await conferirAparelhos(page, conta.envios, false, nome);
    });
  }
}

test("espera, informa a recusa, relê e fecha a confirmação ao perder a rede", async ({
  app,
  page,
}) => {
  const conta = simularAparelhos(false);
  await app.abrir();
  await page.setViewportSize({ width: 390, height: 844 });
  const espera = Promise.withResolvers<void>();
  let primeira = true;
  await page.route(`**/api/v1/consultas/${consulta}`, async (rota) => {
    if (!primeira) return rota.fulfill({ json: { data: conta.listar() } });
    primeira = false;
    await espera.promise;
    return rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    });
  });
  await page.goto("/ajustes");
  await abrirAparelhos(page);
  await expect(page.getByText("Carregando aparelhos…")).toBeVisible();
  await foto(page, "site-carregando");
  espera.resolve();
  await expect(page.getByText("Sem permissão para ver os aparelhos.")).toBeVisible();
  await foto(page, "site-sem-permissao");
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await conferirRede(page, "site");
});

test("sem resposta pede nova confirmação e reenvia o mesmo pedido", async ({ app, page }) => {
  const conta = simularAparelhos(false);
  const pedidos: string[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await app.abrir();
  await page.route(`**/api/v1/consultas/${consulta}`, (rota) =>
    rota.fulfill({ json: { data: conta.listar() } }),
  );
  await page.route("**/api/v1/comandos", (rota) => {
    const pedido = rota.request().postDataJSON();
    if (pedido.command !== comando) return rota.fallback();
    pedidos.push(pedido.operation_id);
    if (pedidos.length === 1) return rota.abort();
    return rota.fulfill({ json: { receipt: conta.enviar(pedido) } });
  });
  await page.goto("/ajustes/aparelhos");
  const abrir = page.getByRole("button", { name: "Desconectar todos" });
  const confirmar = page.getByRole("dialog").getByRole("button", { name: "Desconectar" });
  await abrir.click();
  await confirmar.click();
  await expect(page.getByText("Sem confirmação da desconexão.")).toBeVisible();
  await expect(page.getByText("Mac do escritório")).toBeVisible();
  await expect(abrir).toBeEnabled();
  await foto(page, "site-sem-confirmacao");
  await abrir.click();
  await expect(confirmar).toBeVisible();
  expect(pedidos).toHaveLength(1);
  await confirmar.click();
  await expect(page.getByText("Nenhum aparelho conectado.")).toBeVisible();
  expect(pedidos).toEqual([pedidos[0], pedidos[0]]);
  expect(conta.envios).toHaveLength(1);
});
