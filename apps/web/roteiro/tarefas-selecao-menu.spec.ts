import type { Locator, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { cartaoDaNota, type Casca, expect, test } from "./casca.ts";

const nomes = ["Ateliê", "Caderno"];

async function selecionarDois(page: Page) {
  const caixas = nomes.map((nome) =>
    page.getByRole("checkbox", { name: `Selecionar ${nome}`, exact: true }),
  );
  for (const caixa of caixas) await caixa.click();
  return caixas;
}

async function conferirMenu(page: Page, cartao: Locator, rotulo: string) {
  const botao = page.getByRole("button", { name: rotulo, exact: true });
  const caixas = await selecionarDois(page);

  for (const origem of ["botão direito", "reticências"]) {
    if (origem === "botão direito") await cartao.click({ button: "right" });
    else await botao.click();
    // Sem aguardar a pintura ou o foco do primeiro item.
    await page.keyboard.press("Escape");
    await expect(botao, origem).toHaveAttribute("aria-expanded", "false");
    for (const caixa of caixas) await expect(caixa, origem).toBeChecked();
    await expect(botao, origem).toBeFocused();
    await page.keyboard.press("Escape");
    for (const caixa of caixas) await expect(caixa, origem).not.toBeChecked();
    for (const caixa of caixas) await caixa.click();
  }

  // Pelo teclado, o foco volta ao cartão que pediu o menu.
  await cartao.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Abrir", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cartao).toBeFocused();
  for (const caixa of caixas) await expect(caixa).toBeChecked();
}

test("Esc imediato na pasta preserva o lote até arquivar os dois projetos", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "Os projetos gravam no serviço.");
  await app.abrir();
  for (const nome of nomes) {
    const resposta = await page.request.post("/api/v1/comandos", {
      headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        command: "criarProjeto",
        operation_id: crypto.randomUUID(),
        entity_id: crypto.randomUUID(),
        observed_version: null,
        after: null,
        changes: { name: { next: nome } },
        created_at: new Date().toISOString(),
      },
    });
    expect((await resposta.json()).receipt.result).toBe("applied");
  }
  await abrirDestino(page, ENDERECOS.projetos);
  const pasta = page.getByRole("button", { name: /^Pasta Ateliê:/ });
  await conferirMenu(page, pasta, "Menu do projeto Ateliê");
  await pasta.click({ button: "right" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Arquivar selecionados" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 projetos arquivados" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Restaurar", exact: true })).toHaveCount(2);
});

async function abrirTarefas(page: Page, app: Casca) {
  await app.abrir();
  for (const nome of nomes) await app.tarefaDeOntem(nome);
  await page.reload();
  await abrirDestino(page, ENDERECOS.tarefas);
  return page.getByRole("button", { name: "Ateliê", exact: true });
}

for (const vista of ["Lista", "Quadro"]) {
  test(`Esc imediato em Tarefas preserva a seleção na vista ${vista}`, async ({ page, app }) => {
    const tarefa = await abrirTarefas(page, app);
    if (vista === "Quadro") {
      await page.getByRole("button", { name: "Quadro", exact: true }).click();
    }
    await conferirMenu(page, tarefa, "Menu da tarefa Ateliê");
  });
}

for (const origem of ["botão direito", "Shift+F10"]) {
  test(`Menu repetido em Tarefas com ${origem} mantém a seleção e o foco ao sair`, async ({
    page,
    app,
  }) => {
    const cartao = await abrirTarefas(page, app);
    const caixas = await selecionarDois(page);
    for (const caixa of caixas) await expect(caixa).toBeChecked();
    const botao = page.getByRole("button", { name: "Menu da tarefa Ateliê", exact: true });
    const abrir = page.getByRole("menuitem", { name: "Abrir", exact: true });
    if (origem === "botão direito") await cartao.click({ button: "right" });
    else await cartao.press("Shift+F10");
    await expect(abrir).toBeFocused();

    // O segundo atalho parte da ação em foco, sem focar o cartão de novo.
    if (origem === "botão direito") await cartao.click({ button: "right" });
    else await page.keyboard.press("Shift+F10");
    await page.keyboard.press("Escape");
    await expect(abrir).toHaveCount(0);
    await expect(botao).toHaveAttribute("aria-expanded", "false");
    for (const caixa of caixas) await expect(caixa).toBeChecked();
    await expect(origem === "botão direito" ? botao : cartao).toBeFocused();
  });
}

test("Esc imediato no menu de Notas preserva a seleção", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "As notas gravam no serviço.");
  await app.abrir();
  await abrirDestino(page, ENDERECOS.notas);
  for (const nome of nomes) {
    await page.getByRole("button", { name: "Nova nota rápida" }).click();
    const janela = page.getByRole("dialog", { name: "Nova nota" });
    await janela.getByLabel("Anotação").fill(nome);
    await janela.getByRole("button", { name: "Salvar" }).click();
    await expect(janela).toHaveCount(0);
    await expect(page.getByLabel(`Selecionar ${nome}`)).toBeVisible();
  }
  await conferirMenu(page, cartaoDaNota(page, "Ateliê"), "Menu da nota Ateliê");
});
