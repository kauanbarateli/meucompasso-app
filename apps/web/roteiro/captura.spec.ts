/** Capturar, fechar, converter e desfazer, como a pessoa faz. Roda na casca Next. */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Casca, expect, test } from "./casca.ts";

test.beforeEach(({ casca }) => {
  test.skip(casca !== "next", "A captura grava no serviço.");
});

const janela = (page: Page) => page.getByRole("dialog", { name: "Capturar" });
const campo = (page: Page) => janela(page).getByLabel("O que você quer guardar?");
const aviso = (page: Page) => page.locator(".captura-aviso");

/** O atalho e os botões só respondem com a tela ligada: a marca do vigia é o sinal. */
async function abrir(page: Page, app: Casca) {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
}

async function abrirPendentes(page: Page) {
  await page.getByRole("button", { name: /^Pendentes/ }).click();
  await expect(page).toHaveURL(ENDERECOS.capturas);
}

test("abre, recebe o foco e salva só pelo teclado", async ({ page, app }) => {
  await abrir(page, app);

  await page.keyboard.press("Alt+Shift+KeyC");
  await expect(campo(page)).toBeFocused();
  await page.keyboard.type("Ligar para o contador sintético");
  await page.keyboard.press("Control+Enter");

  await expect(janela(page)).toHaveCount(0);
  await expect(aviso(page)).toContainText("Captura salva.");
  await expect(page.getByRole("button", { name: "Pendentes 1 captura" })).toBeVisible();
});

test("fechar com texto pergunta, e o foco volta a quem abriu", async ({ page, app }) => {
  await abrir(page, app);
  const botao = page.getByRole("button", { name: "Capturar" });
  await botao.click();
  await campo(page).fill("Ideia que não pode sumir");

  await page.keyboard.press("Escape");
  await expect(janela(page).getByText("Descartar o que você escreveu?")).toBeVisible();
  await expect(janela(page).getByRole("button", { name: "Continuar escrevendo" })).toBeFocused();
  // Dois Escape seguidos voltam a escrever, sem fechar nem perder o texto.
  await page.keyboard.press("Escape");
  await expect(campo(page)).toBeFocused();
  await expect(campo(page)).toHaveValue("Ideia que não pode sumir");
  expect(await campo(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(
    "Ideia que não pode sumir".length,
  );

  await janela(page).getByRole("button", { name: "Fechar" }).click();
  await janela(page).getByRole("button", { name: "Descartar" }).click();
  await expect(janela(page)).toHaveCount(0);
  await expect(botao).toBeFocused();
  await expect(page.getByRole("button", { name: "Pendentes", exact: true })).toBeVisible();
});

test("com texto, Esc e o Voltar do navegador voltam um passo de cada vez", async ({
  page,
  app,
}) => {
  await abrir(page, app);
  await page.getByRole("button", { name: "Capturar" }).click();
  await campo(page).fill("Ideia que não pode sumir");
  const linha = janela(page).getByRole("button", { name: "Escolher destino" });
  const pergunta = janela(page).getByText("Descartar o que você escreveu?");

  await linha.click();
  await expect(janela(page).getByRole("button", { name: "Tarefa" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(linha).toBeFocused();
  await expect(pergunta).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(pergunta).toBeVisible();
  await page.goBack();
  await expect(campo(page)).toBeFocused();
  await expect(campo(page)).toHaveValue("Ideia que não pode sumir");
});

test("com destino, vira tarefa que diz de onde veio", async ({ page, app }) => {
  await abrir(page, app);
  await page.getByRole("button", { name: "Capturar" }).click();
  await campo(page).fill("Enviar o relatório sintético");
  await janela(page).getByRole("button", { name: "Escolher destino" }).click();
  await janela(page).getByRole("button", { name: "Tarefa" }).click();
  await expect(janela(page).getByRole("button", { name: "Destino: Tarefa" })).toBeVisible();
  await janela(page).getByRole("button", { name: "Salvar" }).click();
  await expect(aviso(page)).toContainText("Virou tarefa.");

  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByRole("button", { name: /Enviar o relatório sintético/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.getByText("Veio de uma captura de", { exact: false })).toBeVisible();
});

test("desfazer no aviso devolve a captura às pendentes", async ({ page, app }) => {
  await abrir(page, app);
  await page.getByRole("button", { name: "Capturar" }).click();
  await campo(page).fill("Marcar consulta sintética");
  await janela(page).getByRole("button", { name: "Escolher destino" }).click();
  await janela(page).getByRole("button", { name: "Tarefa" }).click();
  await janela(page).getByRole("button", { name: "Salvar" }).click();

  await aviso(page).getByRole("button", { name: "Desfazer" }).click();
  await expect(aviso(page)).toContainText("Conversão desfeita.");
  await abrirPendentes(page);
  await expect(
    page.getByRole("region", { name: "Pendentes" }).getByText("Marcar consulta sintética"),
  ).toBeVisible();
});

test("perder a resposta e salvar de novo não duplica", async ({ page, app }) => {
  await abrir(page, app);
  await page.getByRole("button", { name: "Capturar" }).click();
  await campo(page).fill("Resposta perdida sintética");
  await app.perderProximaResposta();
  await janela(page).getByRole("button", { name: "Salvar" }).click();
  await expect(janela(page).getByRole("alert")).toBeVisible();

  await janela(page).getByRole("button", { name: "Salvar" }).click();
  await expect(janela(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pendentes 1 captura" })).toBeVisible();
});

test("na página, converte em livro, arquiva e exclui com volta", async ({ page, app }) => {
  await abrir(page, app);
  for (const texto of ["Livro sintético", "Guardar para depois", "Apagar por engano"]) {
    await page.getByRole("button", { name: "Capturar" }).click();
    await campo(page).fill(texto);
    await janela(page).getByRole("button", { name: "Salvar" }).click();
    await expect(janela(page)).toHaveCount(0);
  }
  await abrirPendentes(page);
  const item = (texto: string) => page.getByRole("listitem").filter({ hasText: texto });

  await item("Livro sintético").getByRole("button", { name: "Converter" }).click();
  const converter = page.getByRole("dialog", { name: "Converter captura" });
  await converter.getByRole("button", { name: "Livro" }).click();
  await expect(converter.getByLabel("Título do livro")).toHaveValue("Livro sintético");
  await converter.getByRole("button", { name: "Converter" }).click();
  await expect(
    page
      .getByRole("region", { name: "Convertidas" })
      .getByRole("link", { name: "Livro sintético" }),
  ).toBeVisible();

  await item("Guardar para depois").getByRole("button", { name: "Arquivar" }).click();
  await expect(
    page.getByRole("region", { name: "Arquivadas" }).getByText("Guardar para depois"),
  ).toBeVisible();

  await item("Apagar por engano").getByRole("button", { name: "Excluir" }).click();
  await expect(page.getByText("Apagar por engano")).toHaveCount(0);
  await aviso(page).getByRole("button", { name: "Desfazer" }).click();
  await expect(
    page.getByRole("region", { name: "Pendentes" }).getByText("Apagar por engano"),
  ).toBeVisible();
});
