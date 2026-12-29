/** RASC-BIBLIOTECA: saídas com texto na última tecla e releitura da origem. */
import type { Locator, Page } from "@playwright/test";
import { expect, notaSalva, test } from "./casca.ts";

async function proteger(
  page: Page,
  janela: Locator,
  campo: Locator,
  valor: string,
  completo = false,
) {
  await campo.fill(valor);
  const saidas = completo ? ["Escape", "Fechar", "Cancelar", "Voltar"] : ["Escape"];
  for (const saida of saidas) {
    await campo.focus();
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "Voltar") await page.evaluate(() => history.back());
    else await janela.getByRole("button", { name: saida, exact: true }).click();
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando" }).click();
    await expect(campo).toHaveValue(valor);
    await expect(campo).toBeFocused();
  }
}

async function livro(page: Page, titulo = "Livro sintético") {
  await page.getByRole("button", { name: "Adicionar livro", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Adicionar livro" });
  await janela.getByLabel("Título").fill(titulo);
  await janela.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(janela).toHaveCount(0);
}

async function video(page: Page, nome: string, tipo: "film" | "series") {
  await page.getByRole("button", { name: "Adicionar filme ou série" }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar filme ou série" });
  if (tipo === "film") await janela.getByLabel("Tipo").selectOption("film");
  await janela.getByLabel("Título").fill(nome);
  if (tipo === "film") await janela.getByLabel("Duração em minutos").fill("90");
  else await janela.getByLabel("1ª temporada (opcional)").fill("1");
  await janela.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(janela).toHaveCount(0);
}

test("cadastro de livro protege as quatro saídas e fecha direto quando salvo ou intacto", async ({
  page,
  app,
}) => {
  await app.abrir();
  const abrir = page.getByRole("button", { name: "Adicionar livro", exact: true }).first();
  await abrir.click();
  const janela = page.getByRole("dialog", { name: "Adicionar livro" });
  await page.keyboard.press("Escape");
  await expect(janela).toHaveCount(0);
  await abrir.click();
  const titulo = janela.getByLabel("Título");
  await proteger(page, janela, titulo, "Livro sintético", true);
  await janela.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(janela).toHaveCount(0);
});

test("registrar leitura conserva a última edição e fecha após salvar", async ({ page, app }) => {
  await app.abrir();
  await livro(page);
  await page.getByRole("button", { name: "Registrar leitura", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  const minutos = janela.getByLabel("Minutos lidos");
  await proteger(page, janela, minutos, "7");
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  await expect(janela).toHaveCount(0);
});

test("cadastro de vídeo protege as quatro saídas e as escolhas ao lado do texto", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.getByRole("button", { name: "Adicionar filme ou série" }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar filme ou série" });
  await janela.getByLabel("Tipo").selectOption("film");
  await janela.getByLabel("Tipo").selectOption("series");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toHaveCount(0);
  await page.getByRole("button", { name: "Adicionar filme ou série" }).click();
  await janela.getByLabel("Tipo").selectOption("film");
  await proteger(page, janela, janela.getByLabel("Título"), "Filme sintético", true);
  await janela.getByLabel("Duração em minutos").fill("90");
  await janela.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("progresso e edição de vídeo preservam valor inválido e o passo de exclusão", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await video(page, "Filme sintético", "film");
  await page.getByRole("button", { name: "Atualizar progresso de Filme sintético" }).click();
  const progresso = page.getByRole("dialog", { name: "Atualizar progresso" });
  await proteger(page, progresso, progresso.getByLabel("Minuto atual"), "12");
  await progresso.getByRole("button", { name: "Salvar progresso" }).click();
  await expect(progresso).toHaveCount(0);
  await page.getByRole("button", { name: "Editar Filme sintético" }).click();
  const edicao = page.getByRole("dialog", { name: "Editar obra" });
  const titulo = edicao.getByLabel("Título");
  await proteger(page, edicao, titulo, "");
  await titulo.fill("Filme revisado");
  await edicao.getByRole("button", { name: "Excluir obra" }).click();
  const exclusao = page.getByRole("dialog", { name: "Excluir obra" });
  await exclusao.getByRole("button", { name: "Manter a obra" }).click();
  await expect(titulo).toHaveValue("Filme revisado");
  await edicao.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(edicao).toHaveCount(0);
});

test("fim de temporada protege a quantidade digitada", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await video(page, "Série sintética", "series");
  await page.getByRole("button", { name: "Marcar episódio 1 como visto" }).click();
  const janela = page.getByRole("dialog", { name: "Fim da 1ª temporada" });
  await proteger(page, janela, janela.getByLabel("Episódios da 2ª temporada (opcional)"), "3");
  await janela.getByRole("button", { name: "Cadastrar próxima temporada" }).click();
  await expect(janela).toHaveCount(0);
});

test("vínculo de nota conserva escolha e página após a fonte mudar", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "a nota é criada no serviço local");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Notas", exact: true }).click();
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await page.getByRole("textbox", { name: "Título" }).fill("Nota sintética");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await livro(page);
  await page.getByRole("button", { name: "Notas de Livro sintético" }).click();
  const janela = page.getByRole("dialog", { name: "Notas de Livro sintético" });
  const nota = janela.getByLabel("Nota", { exact: true });
  await nota.selectOption({ label: "Nota sintética" });
  const pagina = janela.getByLabel("Página (opcional)");
  await proteger(page, janela, pagina, "4");
  await page.route(
    "**/api/v1/consultas/notasDasObras*",
    (rota) => rota.fulfill({ json: { data: { ligacoes: [], disponiveis: [] } } }),
    { times: 1 },
  );
  const releitura = page.waitForResponse((r) => r.url().includes("/consultas/notasDasObras"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await releitura;
  await expect(janela).toBeVisible();
  await expect(pagina).toHaveValue("4");
  await expect(nota.locator("option:checked")).toHaveText("Nota sintética");
  await janela.getByRole("button", { name: "Ligar nota" }).click();
  await expect(janela).toHaveCount(0);
});

test("falha da releitura da estante não desmonta o progresso de vídeo", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "a releitura é interceptada na API local");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await video(page, "Filme de releitura", "film");
  await page.getByRole("button", { name: "Atualizar progresso de Filme de releitura" }).click();
  const janela = page.getByRole("dialog", { name: "Atualizar progresso" });
  const minuto = janela.getByLabel("Minuto atual");
  await minuto.fill("12");
  await page.route(
    "**/api/v1/consultas/estanteDaBiblioteca*",
    (rota) => rota.fulfill({ status: 503, json: { error: { code: "indisponivel" } } }),
    { times: 1 },
  );
  const leitura = page.waitForResponse((r) => r.url().includes("/consultas/estanteDaBiblioteca"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await leitura;
  await expect(janela).toBeVisible();
  await expect(minuto).toHaveValue("12");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toHaveCount(0);
});
