import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

const folha = (page: Page) => page.getByRole("dialog", { name: "Detalhes da tarefa" });

function visibilidade(page: Page, valor: "hidden" | "visible") {
  return page.evaluate((estado) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  }, valor);
}

const saidas = [
  { nome: "Voltar", executar: (page: Page) => page.evaluate(() => history.back()) },
  { nome: "Esc", executar: (page: Page) => page.keyboard.press("Escape") },
  { nome: "duas entradas", executar: (page: Page) => page.evaluate(() => history.go(-2)) },
];

for (const { nome, executar } of saidas) {
  test(`protege o texto escrito após salvar na aba coberta ao sair por ${nome}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A cobertura de sessão acontece na casca Next.");
    await app.abrir();
    await app.tarefaDeOntem("Título inicial");
    await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-vigia", "");
    await page.getByRole("button", { name: "Título inicial", exact: true }).click();
    const detalhe = folha(page);
    const titulo = detalhe.getByLabel("Título", { exact: true });
    await titulo.fill("Título salvo");

    const enviada = page.waitForRequest("**/api/v1/comandos");
    const soltar = await app.segurarEnvio();
    await detalhe.getByRole("button", { name: "Salvar", exact: true }).click();
    await enviada;
    const cobertura = page.locator("[data-com-conta][data-sessao-por-conferir]");
    await visibilidade(page, "hidden");
    await expect(cobertura.first()).toBeAttached();
    await soltar();
    await expect(page.locator("button[data-tarefa]")).toHaveText("Título salvo");

    await visibilidade(page, "visible");
    await expect(cobertura).toHaveCount(0);
    // A resposta confirmou a tarefa. A folha fica aberta com a versão salva.
    await expect(titulo).toHaveValue("Título salvo");
    const descricao = detalhe.getByLabel("Descrição");
    await descricao.fill("Texto novo por salvar");
    await executar(page);
    await expect(detalhe.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await detalhe.getByRole("button", { name: "Continuar editando" }).click();
    await expect(descricao).toHaveValue("Texto novo por salvar");
    await expect(descricao).toBeFocused();

    await page.keyboard.press("Escape");
    await detalhe.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(detalhe).toBeHidden();
    await page.getByRole("button", { name: "Título salvo", exact: true }).click();
    await expect(detalhe.getByLabel("Descrição")).toHaveValue("");
  });
}
