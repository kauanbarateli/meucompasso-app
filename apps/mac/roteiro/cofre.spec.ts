/** Exercita a casca empacotada com a ponte e os dados sintéticos do roteiro. */
import { expect, test } from "@playwright/test";

test("abre o Cofre na casca e informa o tempo até a tela", async ({ page }, info) => {
  await page.addInitScript(() => {
    let webkit: unknown;
    Object.defineProperty(window, "webkit", {
      configurable: true,
      get: () => webkit,
      set: (valor) => {
        const ponte = valor.messageHandlers.ponte;
        const enviar = ponte.postMessage.bind(ponte);
        ponte.postMessage = (mensagem: { type: string; name?: string }) =>
          mensagem.type === "consultar" && mensagem.name === "situacaoDoCofre"
            ? Promise.resolve({ contract: "ponte-mac/v1", ok: true, data: { state: "empty" } })
            : enviar(mensagem);
        webkit = valor;
      },
    });
  });
  await page.goto("/?cofre=vazio");
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  const entrada = page.getByRole("link", { name: "Cofre", exact: true });
  await expect(entrada).toBeVisible();
  const inicio = Date.now();
  await entrada.click();
  await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  const duracao = Date.now() - inicio;
  info.annotations.push({ type: "abertura do Cofre", description: `${duracao} ms` });
  console.log(`Abertura do Cofre na casca: ${duracao} ms`);
  await expect(page).toHaveURL(/\/cofre$/);
});

for (const [caso, endereco] of [
  ["fora da conta", "/"],
  ["desativado pela pessoa", "/?desativado=cofre"],
] as const) {
  test(`com o Cofre ${caso}, o app não pede a situação dele`, async ({ page }) => {
    await page.addInitScript(() => {
      const pedidos: string[] = [];
      Object.assign(window, { pedidosDaPonte: pedidos });
      let webkit: unknown;
      Object.defineProperty(window, "webkit", {
        configurable: true,
        get: () => webkit,
        set: (valor) => {
          const ponte = valor.messageHandlers.ponte;
          const enviar = ponte.postMessage.bind(ponte);
          ponte.postMessage = (mensagem: unknown) => {
            pedidos.push(JSON.stringify(mensagem));
            return enviar(mensagem);
          };
          webkit = valor;
        },
      });
    });
    await page.goto(endereco);
    await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
    await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
    await expect(page.getByRole("link", { name: "Cofre", exact: true })).toHaveCount(0);
    // Um pedido atrasado sairia depois de as áreas chegarem: dá tempo a ele.
    await page.waitForTimeout(500);
    const pedidos = await page.evaluate(
      () => (window as unknown as { pedidosDaPonte: string[] }).pedidosDaPonte,
    );
    expect(pedidos.some((pedido) => pedido.includes("escolhasDeModulos"))).toBe(true);
    expect(pedidos.filter((pedido) => pedido.includes("situacaoDoCofre"))).toEqual([]);
  });
}

for (const [caso, local] of [
  ["com o serviço neste Mac", true],
  ["com o serviço fora deste Mac", false],
] as const) {
  test(`${caso}, o Cofre ${local ? "avisa" : "não avisa"} que é só para teste`, async ({
    page,
  }) => {
    await page.addInitScript((marcado) => {
      Object.defineProperty(globalThis, "__servicoDesteMac", { value: marcado });
      let webkit: unknown;
      Object.defineProperty(window, "webkit", {
        configurable: true,
        get: () => webkit,
        set: (valor) => {
          const ponte = valor.messageHandlers.ponte;
          const enviar = ponte.postMessage.bind(ponte);
          ponte.postMessage = (mensagem: { type: string; name?: string }) =>
            mensagem.type === "consultar" && mensagem.name === "situacaoDoCofre"
              ? Promise.resolve({ contract: "ponte-mac/v1", ok: true, data: { state: "empty" } })
              : enviar(mensagem);
          webkit = valor;
        },
      });
    }, local);
    await page.goto("/cofre");

    await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(page.getByText("Só para teste. Não guarde senha de verdade ainda.")).toHaveCount(
      local ? 1 : 0,
    );
  });
}
