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
  await page.goto("/");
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
