import { expect, test } from "./casca.ts";

test("mostra três prioridades, conclui, repõe e desfaz sem recarregar", async ({ page, app }) => {
  await app.abrir();
  await expect(page.getByRole("heading", { name: "Seu dia" })).toHaveCount(0);
  for (const titulo of ["Prioridade A", "Prioridade B", "Prioridade C", "Prioridade D"]) {
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    await janela.getByLabel("O que você precisa fazer?").fill(titulo);
    await janela.getByLabel("Prazo").selectOption("hoje");
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await page.getByRole("button", { name: "Voltar ao painel" }).click();
  }
  const bloco = page.locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) });
  await expect(bloco.getByRole("listitem")).toHaveCount(3);
  await expect(bloco.getByText("Prioridade A")).toBeVisible();
  await expect(bloco.getByRole("button", { name: "Ver tudo" })).toBeVisible();
  await app.enviando(() => bloco.getByRole("checkbox", { name: "Concluir Prioridade A" }).click());
  await expect(bloco.getByText("Prioridade D")).toBeVisible();
  await app.enviando(() => bloco.getByRole("button", { name: "Desfazer" }).click());
  await expect(bloco.getByText("Prioridade A")).toBeVisible();
});
