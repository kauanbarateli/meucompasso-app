/** Escrever, sair, voltar e transformar uma captura em nota, como a pessoa faz. */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Casca, cartaoDaNota, expect, notaSalva, test } from "./casca.ts";

test.beforeEach(({ casca }) => {
  test.skip(casca !== "next", "As notas gravam no serviço.");
});

const texto = (page: Page) => page.getByRole("textbox", { name: "Texto da nota" });
const barra = (page: Page) => page.getByRole("toolbar", { name: "Formatação" });

async function abrirNotas(page: Page, app: Casca) {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await page.locator(`a[href="${ENDERECOS.notas}"]`).first().click();
  await expect(page.getByRole("heading", { name: "Notas", level: 1 })).toBeVisible();
}

test("escreve, salva sozinho e continua lá depois de recarregar", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await page.keyboard.type("Reunião sintética");
  await texto(page).click();
  await barra(page).getByRole("button", { name: "Lista", exact: true }).click();
  await page.keyboard.type("primeiro ponto");
  await page.keyboard.press("Enter");
  await page.keyboard.type("segundo ponto");

  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await cartaoDaNota(page, "Reunião sintética").click();

  await expect(texto(page).getByRole("listitem")).toHaveText(["primeiro ponto", "segundo ponto"]);
});

test("sair da nota grava na hora, e o texto volta como estava", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await texto(page).click();
  await page.keyboard.type("Texto escrito e largado em seguida");

  await app.enviando(async () => {
    await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  });
  await page.locator(`a[href="${ENDERECOS.notas}"]`).first().click();
  await cartaoDaNota(page, "Texto escrito e largado").click();

  await expect(texto(page)).toContainText("Texto escrito e largado em seguida");
});

test("a nota nova que ficou vazia não é guardada", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.locator(`a[href="${ENDERECOS.notas}"]`).first().click();

  await expect(page.getByText("Nenhuma nota aqui.")).toBeVisible();
});

test("uma captura vira nota, que diz de onde veio", async ({ page, app }) => {
  await app.abrir();
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await page.getByRole("button", { name: "Capturar" }).click();
  const janela = page.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Ideia que vira nota");
  await janela.getByRole("button", { name: "Escolher destino" }).click();
  await janela.getByRole("button", { name: "Nota" }).click();
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator(".captura-aviso")).toContainText("Virou nota.");

  await page.locator(`a[href="${ENDERECOS.notas}"]`).first().click();
  await cartaoDaNota(page, "Ideia que vira nota").click();

  await expect(page.getByRole("link", { name: /Veio de uma captura de/ })).toBeVisible();
  await expect(texto(page)).toContainText("Ideia que vira nota");
});

test("estreita, a nota toma o lugar da lista e o voltar devolve o foco", async ({ page, app }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota rápida" }).click();
  const janela = page.getByRole("dialog", { name: "Nova nota" });
  await janela.getByLabel("Anotação").fill("Referências para a próxima reunião");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);

  const cartao = cartaoDaNota(page, "Referências para a próxima");
  await cartao.click();
  await expect(texto(page)).toBeVisible();
  await expect(cartao).toBeHidden();
  await page.goBack();

  await expect(cartao).toBeFocused();
});

test("arquiva, exclui e restaura, e nada se perde no caminho", async ({ page, app }) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await page.keyboard.type("Roteiro da viagem");
  await texto(page).click();
  await page.keyboard.type("Passagens e hospedagem");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Arquivar", exact: true }).click();
  await expect(page.getByText("Nota arquivada.")).toBeVisible();
  await page.getByRole("button", { name: "Arquivadas" }).click();
  await cartaoDaNota(page, "Roteiro da viagem").click();
  await expect(texto(page)).toContainText("Passagens e hospedagem");

  await page.getByRole("button", { name: "Excluir nota" }).click();
  await page.getByRole("button", { name: "Excluídas" }).click();
  await page.getByRole("button", { name: "Restaurar Roteiro da viagem" }).click();

  await expect(page.getByText("Nota restaurada.")).toBeVisible();
});

test("o endereço de link volta ao campo depois de Escape e do segundo clique", async ({
  page,
  app,
}) => {
  await abrirNotas(page, app);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  const botao = barra(page).getByRole("button", { name: "Link", exact: true });
  await botao.click();
  const endereco = page.getByLabel("Endereço do link");
  await endereco.pressSequentially("https://exemplo.invalid/sintetico");
  await page.keyboard.press("Escape");
  await expect(endereco).toHaveCount(0);
  await botao.click();
  await expect(endereco).toHaveValue("https://exemplo.invalid/sintetico");
  await botao.click();
  await botao.click();
  await expect(endereco).toHaveValue("https://exemplo.invalid/sintetico");
});

test("a tela de notas mantém margens, controles e conteúdo visível na largura estreita", async ({
  page,
  app,
}) => {
  await abrirNotas(page, app);
  const tela = page.locator(".notas");
  await expect(tela).toHaveCSS("padding-left", "34px");
  await expect(tela).toHaveCSS("padding-right", "34px");
  await page.getByRole("button", { name: "Nova nota rápida" }).click();
  const janela = page.getByRole("dialog", { name: "Nova nota" });
  await janela.getByLabel("Anotação").fill("Nota visual sintética");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  const caixa = page.getByRole("checkbox", { name: "Selecionar Nota visual sintética" });
  await expect(caixa.locator("xpath=ancestor::label[contains(@class, 'selecao')]")).toHaveCount(1);
  const cartao = cartaoDaNota(page, "Nota visual sintética");
  const caderno = cartao.locator(".notas-cartao-caderno");
  const linhas = await caderno.evaluate((elemento) => {
    const estilo = getComputedStyle(elemento);
    return elemento.getBoundingClientRect().height / Number.parseFloat(estilo.lineHeight);
  });
  expect(linhas).toBeLessThan(1.5);
  await cartao.click();
  const titulo = page.getByRole("textbox", { name: "Título" });
  await expect(titulo).toBeVisible();
  await expect(barra(page).getByRole("button", { name: "Negrito" })).toHaveClass(/botao--suave/);
  const posicao = await page.locator(".nota-aberta").evaluate((raiz) => {
    const editor = raiz.querySelector(".nota-editor");
    const relacoes = raiz.querySelector(".nota-relacoes");
    return Boolean(
      editor &&
        relacoes &&
        editor.compareDocumentPosition(relacoes) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(posicao).toBe(true);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(tela).toHaveCSS("padding-left", "16px");
  await expect(tela).toHaveCSS("padding-right", "16px");
  await expect(texto(page)).toBeVisible();
  await page.evaluate(() => document.documentElement.setAttribute("data-mc-theme", "grafite"));
  await expect(texto(page)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(texto(page)).toBeVisible();
  await expect(texto(page)).toContainText("Nota visual sintética");
  await expect(page.getByRole("heading", { name: "Nenhuma nota aberta" })).toHaveCount(0);
});
