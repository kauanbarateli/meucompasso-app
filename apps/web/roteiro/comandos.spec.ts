/** O percurso só pelo teclado: navegar, criar, concluir, alternar, capturar e trocar (UX-01). */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Casca, expect, test } from "./casca.ts";

test.beforeEach(({ casca }) => {
  test.skip(casca !== "next", "Os atalhos da conta vêm do serviço.");
});

const busca = (page: Page) => page.getByRole("dialog", { name: /^Buscar no / });
const campo = (page: Page) => page.getByRole("combobox", { name: "Buscar no aplicativo" });
const captura = (page: Page) => page.getByRole("dialog", { name: "Capturar" });

const apple = (page: Page) => page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent));

async function abrir(page: Page, app: Casca) {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
}

test("vai às telas, cria, conclui e alterna sem o ponteiro", async ({ page, app }) => {
  await abrir(page, app);

  await page.keyboard.press("Alt+Shift+Digit2");
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.tarefas}$`));
  await page.keyboard.press("Alt+Shift+KeyT");
  const nova = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(nova).toBeVisible();
  await page.keyboard.type("Revisar o percurso");
  await page.keyboard.press("Enter");
  // A janela continua aberta, com a confirmação, e o foco em quem a fecha.
  const salva = page.getByRole("dialog", { name: "Tarefa salva" });
  await expect(salva.getByRole("button", { name: "Voltar às tarefas" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(salva).toBeHidden();

  // A linha também tem o botão do menu, com o título no nome: aqui é o que abre a tarefa.
  const linha = page.getByRole("button", { name: "Revisar o percurso", exact: true });
  await linha.focus();
  await expect(linha).toBeFocused();
  await page.keyboard.press("Alt+Shift+Enter");
  await expect(page.getByRole("checkbox", { name: "Reabrir Revisar o percurso" })).toBeChecked();

  await page.keyboard.press("Alt+Shift+KeyQ");
  await expect(page.getByRole("button", { name: "Quadro" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a captura abre de Projetos, salva e devolve a pessoa ao mesmo ponto", async ({
  page,
  app,
}) => {
  await abrir(page, app);
  await page.keyboard.press("Alt+Shift+Digit4");
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.projetos}$`));
  const origem = page.getByRole("button", { name: "Novo projeto" });
  // O cabeçalho já mostra o botão, desativado, enquanto a tela abre: focar antes não pega.
  await expect(origem).toBeEnabled();
  await origem.focus();
  await expect(origem).toBeFocused();

  await page.keyboard.press("Alt+Shift+KeyC");
  await expect(captura(page)).toBeVisible();
  await page.keyboard.type("Ideia sintética");
  await page.keyboard.press("Control+Enter");

  await expect(captura(page)).toBeHidden();
  await expect(origem).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.projetos}$`));
});

test("pela janela: acha o comando pelo nome e executa com Enter", async ({ page, app }) => {
  await abrir(page, app);
  await page.keyboard.press((await apple(page)) ? "Meta+k" : "Control+k");
  await campo(page).fill("nova nota");
  await expect(busca(page).getByRole("option", { name: /Nova nota/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${ENDERECOS.notas}`));
  await expect(page.getByRole("textbox", { name: "Título" })).toBeVisible();
});

test("num campo o atalho não dispara", async ({ page, app }) => {
  await abrir(page, app);
  await page.keyboard.press((await apple(page)) ? "Meta+k" : "Control+k");
  await campo(page).press("Alt+Shift+Digit2");
  await expect(busca(page)).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`${ENDERECOS.tarefas}$`));
});

test("troca a combinação, recusa a reservada e restaura a de fábrica", async ({ page, app }) => {
  await abrir(page, app);
  await page.goto("/ajustes/atalhos");
  const trocar = page.getByRole("button", { name: "Trocar o atalho: Capturar" });
  const aviso = page.locator(".atalhos-aviso");

  await trocar.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press((await apple(page)) ? "Meta+t" : "Control+t");
  await expect(aviso).toContainText("janelas e abas");
  await page.keyboard.press("Alt+Shift+KeyT");
  await expect(aviso).toContainText("já é de “Nova tarefa”");
  await page.keyboard.press("Alt+Shift+KeyJ");
  await expect(trocar).toBeFocused();
  // Liberado de novo, a troca já foi gravada: recarregar antes perderia o pedido.
  await expect(trocar).toBeEnabled();

  // A troca vale depois de recarregar, e a combinação antiga deixa de valer.
  await page.reload();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await expect(page.getByRole("listitem").filter({ hasText: "Capturar" })).toContainText("J");
  await page.keyboard.press("Alt+Shift+KeyC");
  await expect(captura(page)).toBeHidden();
  await page.keyboard.press("Alt+Shift+KeyJ");
  await expect(captura(page)).toBeVisible();
  await page.keyboard.press("Escape");

  // Tirar e Restaurar se desabilitam depois de usados: o foco não cai.
  const tirar = page.getByRole("button", { name: "Tirar o atalho: Capturar" });
  await tirar.focus();
  await page.keyboard.press("Enter");
  await expect(tirar).toBeDisabled();
  await expect(trocar).toBeFocused();
  await expect(trocar).toBeEnabled();

  const restaurar = page.getByRole("button", { name: "Restaurar os atalhos de fábrica" });
  await restaurar.focus();
  await page.keyboard.press("Enter");
  await expect(restaurar).toBeDisabled();
  const primeiro = page.getByRole("button", { name: /^Trocar o atalho: / }).first();
  await expect(primeiro).toBeFocused();
  await expect(primeiro).toBeEnabled();
  await page.keyboard.press("Alt+Shift+KeyC");
  await expect(captura(page)).toBeVisible();
});
