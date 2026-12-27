import { expect, test } from "./casca.ts";

test("cria curso, matérias e aulas e mostra a base por aulas", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Tipografia sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Tipografia sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("0 de 2 aulas").first()).toBeVisible();
  await page.getByRole("checkbox", { name: "Concluir Aula 1" }).check();
  await expect(page.getByText("1 de 2 aulas").first()).toBeVisible();
  await expect(page.getByText("50%").first()).toBeVisible();
});

test("propõe curso e caderno depois de criar um projeto de estudos", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa os vínculos do projeto no serviço.");
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const projeto = page.getByRole("dialog", { name: "Novo projeto" });
  await projeto.getByLabel("Nome do projeto").fill("Projeto sintético de estudos");
  await projeto.getByLabel("É de estudos").check();
  await projeto.getByRole("button", { name: "Salvar" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await expect(proposta.getByLabel("Nome do curso")).toHaveValue("Projeto sintético de estudos");
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
});

test("cria o plano até a prova, mostra a prévia e fixa uma sessão", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Cor sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Criar plano" }).click();
  const janela = page.getByRole("dialog", { name: "Criar plano" });
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await janela.getByLabel("Data da prova").fill(prova);
  await janela.getByLabel("Minutos por dia").fill("60");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  await page.getByRole("button", { name: "Ver plano" }).click();
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  await linha.getByLabel("Minutos").fill("241");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Mais de quatro horas");
  await linha.getByLabel("Minutos").fill("30");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  const semana = linha.locator("xpath=../..");
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  await linha.getByLabel("Minutos").fill("15");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  await linha.getByRole("button", { name: "Desfazer registro" }).click();
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
});
