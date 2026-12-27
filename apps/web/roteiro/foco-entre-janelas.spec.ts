/** Reproduz o aviso de fechamento que chega depois de outra janela receber foco. */
import { expect, test } from "./casca.ts";

test("o fechamento tardio não tira o foco do campo de outra janela", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const busca = page.getByRole("dialog", { name: /^Buscar no / });
  await expect(busca).toBeVisible();
  await busca.evaluate((elemento) => {
    const pagina = window as Window & {
      __janelaAnterior?: HTMLDialogElement;
      __closeRetido?: boolean;
    };
    const dialogo = elemento as HTMLDialogElement;
    pagina.__janelaAnterior = dialogo;
    dialogo.addEventListener(
      "close",
      (evento) => {
        evento.stopImmediatePropagation();
        pagina.__closeRetido = true;
      },
      { capture: true, once: true },
    );
    dialogo.close();
  });
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __closeRetido?: boolean }).__closeRetido))
    .toBe(true);

  await page.getByRole("button", { name: "Capturar", exact: true }).first().click();
  const captura = page.getByRole("dialog", { name: "Capturar", exact: true });
  const campo = captura.getByLabel("O que você quer guardar?");
  await expect(captura).toBeVisible();
  await campo.focus();
  await expect(campo).toBeFocused();
  await page.evaluate(() => {
    const anterior = (window as Window & { __janelaAnterior?: HTMLDialogElement }).__janelaAnterior;
    if (!anterior) throw new Error("Falta a janela anterior.");
    anterior.dispatchEvent(new Event("close"));
  });
  await expect(busca).toHaveCount(0);
  await expect(campo).toBeFocused();
  await page.keyboard.type("Texto sintético na segunda janela");
  await expect(campo).toHaveValue("Texto sintético na segunda janela");
});
