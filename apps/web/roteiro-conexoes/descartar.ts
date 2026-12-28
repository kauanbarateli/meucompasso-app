import { expect, type Locator } from "@playwright/test";

/** Com o campo mudado, sair por Escape ou por Voltar pergunta antes, e continuar conserva o texto. */
export async function perguntaAntesDeDescartar(janela: Locator, campo: Locator) {
  const escrito = await campo.inputValue();
  const saidas = [
    async () => {
      // Duas vezes: no segundo Escape seguido, o navegador pode não consultar a página.
      await janela.page().keyboard.press("Escape");
      await janela.page().keyboard.press("Escape");
    },
    () => janela.getByRole("button", { name: "Voltar", exact: true }).click(),
  ];
  for (const sair of saidas) {
    await sair();
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando" }).click();
    await expect(campo).toHaveValue(escrito);
  }
}
