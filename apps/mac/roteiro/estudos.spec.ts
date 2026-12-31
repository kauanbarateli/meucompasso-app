import { expect, test } from "@playwright/test";
import { abrirDestino } from "../../web/roteiro/abrir-destino.ts";

test("Estudos informa a falta de cópia no Mac sem internet e retoma quando ela volta", async ({
  page,
}) => {
  await page.goto("/");
  await abrirDestino(page, "/estudos");
  await page.getByRole("button", { name: "Novo curso" }).click();
  const curso = page.getByRole("dialog", { name: "Novo curso" });
  await curso.getByLabel("Nome do curso").fill("Curso sintético");
  await curso.getByLabel("Criar caderno").uncheck();
  await curso.getByRole("button", { name: "Criar", exact: true }).click();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Matéria sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Matéria sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  const bloco = page.getByRole("region", { name: "Aulas e revisões" });
  await expect(bloco.getByText("Aula 1", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
  });
  await page.locator('nav a[href="/tarefas"]').first().click();
  await abrirDestino(page, "/estudos");
  await expect(bloco.getByRole("alert")).toContainText("Sem internet");
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
  });
  await bloco.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(bloco.getByText("Aula 1", { exact: true })).toBeVisible();
});
