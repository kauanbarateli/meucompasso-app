/**
 * O retorno do aceite num navegador de verdade. O navegador aplica `form-action` também ao
 * redirecionamento do formulário, e nenhum teste em processo vê isso.
 */
import type { Page } from "@playwright/test";
import { ESQUEMA, expect, test } from "./apoio.ts";

/** O que o navegador reclamou da política de conteúdo, em qualquer dos dois motores. */
function bloqueios(page: Page) {
  const lista: string[] = [];
  page.on("console", (mensagem) => {
    if (/form-action|Content Security Policy/.test(mensagem.text())) lista.push(mensagem.text());
  });
  return lista;
}

for (const [botao, parametro] of [
  ["Aceitar", "code"],
  ["Recusar", "error"],
] as const) {
  test(`${botao}: a resposta chega ao cliente no loopback`, async ({ page, servico }) => {
    const bloqueado = bloqueios(page);
    await servico.chegarAoAceite(page, "loopback");
    await page.getByRole("button", { name: botao }).click();
    await expect.poll(() => servico.recebidos.length).toBe(1);
    expect(servico.recebidos[0]?.searchParams.get(parametro)).toBeTruthy();
    expect(servico.recebidos[0]?.searchParams.get("state")).toBe("estado-do-cliente");
    expect(bloqueado).toEqual([]);
  });

  test(`${botao}: o navegador segue para o esquema próprio`, async ({
    page,
    browserName,
    servico,
  }) => {
    const bloqueado = bloqueios(page);
    await servico.chegarAoAceite(page, "esquema");
    // Nenhum app atende o esquema aqui. O Chromium pede o endereço; o WebKit interrompe a
    // carga do formulário ao entregá-lo ao sistema. Bloqueado pela política, ele a cancela.
    const tentativa =
      browserName === "chromium"
        ? page.waitForEvent("request", (r) => r.url().startsWith(`${ESQUEMA}?`))
        : page.waitForEvent("requestfailed", (r) => r.method() === "POST");
    await page.getByRole("button", { name: botao }).click({ noWaitAfter: true });
    const pedido = await tentativa;
    if (browserName === "webkit")
      expect(pedido.failure()?.errorText).toBe("Frame load interrupted");
    const destino = new URL(servico.destinos.at(-1) ?? "");
    expect(destino.protocol).toBe("app.exemplo:");
    expect(destino.searchParams.get(parametro)).toBeTruthy();
    expect(bloqueado).toEqual([]);
  });
}
