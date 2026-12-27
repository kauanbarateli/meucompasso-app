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
    await expect(page).toHaveURL(ENDERECOS.tarefas);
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
    const documento = await page.evaluate(() => performance.timeOrigin);
    const pergunta = detalhe.getByRole("heading", { name: "Descartar alterações?" });
    let confirmouNoNavegador = false;
    page.on("dialog", async (aviso) => {
      if (aviso.type() === "beforeunload") confirmouNoNavegador = true;
      await aviso.dismiss();
    });
    await executar(page);
    if (nome === "duas entradas") {
      await expect
        .poll(async () => confirmouNoNavegador || (await pergunta.isVisible()))
        .toBe(true);
      if (!(await pergunta.isVisible())) await page.keyboard.press("Escape");
    }
    await expect(pergunta).toBeVisible();
    const continuar = detalhe.getByRole("button", { name: "Continuar editando" });
    await expect(continuar).toBeFocused();
    await continuar.click();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documento);
    await expect(descricao).toHaveValue("Texto novo por salvar");
    if (confirmouNoNavegador) await expect(detalhe.locator(":focus")).toHaveCount(1);
    else await expect(descricao).toBeFocused();

    await page.keyboard.press("Escape");
    await detalhe.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(detalhe).toBeHidden();
    await page.getByRole("button", { name: "Título salvo", exact: true }).click();
    await expect(detalhe.getByLabel("Descrição")).toHaveValue("");
  });
}

test("a folha que reabre coberta deixa escrever no primeiro campo escolhido", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A cobertura de sessão acontece na casca Next.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa recarregada");
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByRole("button", { name: "Tarefa recarregada", exact: true }).click();
  await expect(folha(page).getByLabel("Título", { exact: true })).toHaveValue("Tarefa recarregada");

  // A conferência da sessão só responde depois que a folha abriu por baixo da cobertura.
  let responder = () => {};
  const espera = new Promise<void>((pronto) => {
    responder = pronto;
  });
  await page.route("**/api/v1/consultas/minhaConta", async (rota) => {
    await espera;
    await rota.continue().catch(() => {});
  });
  const aberta = page.locator("dialog.tarefa-lateral[open]");
  try {
    await page.reload({ waitUntil: "commit" });
    await expect(aberta).toBeAttached();
    await expect(aberta).toBeHidden();
  } finally {
    responder();
    await page.unrouteAll({ behavior: "wait" });
  }

  const descricao = folha(page).getByLabel("Descrição");
  await descricao.click();
  await page.keyboard.type("Texto depois da cobertura", { delay: 30 });
  const medida = await page.evaluate(() => {
    const folha = document.querySelector<HTMLDialogElement>("dialog.tarefa-lateral");
    return {
      aberta: folha?.open ?? false,
      descricao: folha?.querySelectorAll("textarea")[1]?.value ?? null,
      ativo: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
    };
  });
  console.log(JSON.stringify({ gesto: "clique e teclas uma a uma", ...medida }));
  await expect(descricao).toBeFocused();
  await expect(descricao).toHaveValue("Texto depois da cobertura");
});
