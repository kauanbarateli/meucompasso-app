import { expect, test } from "./casca.ts";
import type { DesfechoDoEnvio } from "./envios.ts";

const respostas = [
  { nome: "resposta certa", fim: undefined },
  { nome: "recusa", fim: "recusada", aviso: "Gravação recusada para a prova." },
  { nome: "sem resposta", fim: "sem_resposta", aviso: /Sem resposta/ },
] satisfies { nome: string; fim: DesfechoDoEnvio | undefined; aviso?: string | RegExp }[];

for (const { nome, fim, aviso } of respostas) {
  test(`Nova tarefa conserva os campos durante o envio com ${nome}`, async ({ page, app }) => {
    const titulo = "Tarefa antes de enviar";
    const textoDepois = " e texto posterior";
    await app.abrir();
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    const campo = janela.getByLabel("O que você precisa fazer?");
    const prazo = janela.getByLabel("Prazo");
    await campo.fill(titulo);
    const liberar = await app.segurarEnvio();
    try {
      const salvar = janela.getByRole("button", { name: "Salvar tarefa", exact: true });
      await salvar.click();
      await expect(salvar).toBeDisabled();
      await campo.focus();
      await page.keyboard.press("End");
      await page.keyboard.type(textoDepois);
      await expect(campo).toHaveValue(titulo);
      await expect(campo).toHaveJSProperty("readOnly", true);
      await expect(prazo).toBeDisabled();
      await expect(prazo).toHaveValue("hoje");
    } finally {
      await liberar(fim);
    }

    if (!aviso) {
      const salva = page.getByRole("dialog", { name: "Tarefa salva" });
      await expect(salva.getByText(titulo, { exact: false })).toBeVisible();
      await expect(salva.getByText(textoDepois, { exact: false })).toHaveCount(0);
    } else {
      await expect(janela.getByRole("alert")).toHaveText(aviso);
      await expect(campo).toHaveValue(titulo);
      await expect(campo).toBeEditable();
      await prazo.selectOption("sem_data");
      await expect(prazo).toHaveValue("sem_data");
      await campo.focus();
      await campo.evaluate((elemento) => {
        if (elemento instanceof HTMLInputElement)
          elemento.setSelectionRange(elemento.value.length, elemento.value.length);
      });
      await page.keyboard.type(textoDepois);
      await expect(campo).toHaveValue(titulo + textoDepois);
    }
  });
}
