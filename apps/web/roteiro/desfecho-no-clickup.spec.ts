import { expect, test } from "./casca.ts";
import { conectarSimuladores, executarFila } from "./percurso-integracoes.ts";

test("depois de confirmar, a janela diz o desfecho e de que tarefa", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa o serviço web e o ClickUp simulado.");
  await app.abrir();
  await conectarSimuladores(page);
  await page.getByText("Tarefa de exemplo", { exact: true }).first().click();
  await page
    .getByRole("dialog", { name: "Tarefa de ClickUp" })
    .getByRole("button", { name: "Alterar no ClickUp", exact: true })
    .click();
  const alteracao = page.getByRole("dialog", { name: "Alterar no ClickUp" });
  await alteracao.getByLabel("Situação no ClickUp", { exact: true }).selectOption("complete");
  // Quem entrou por outra aba só tem nome na leitura feita depois de propor.
  const releitura = page.waitForRequest((pedido) =>
    pedido.url().includes("/consultas/alteracaoClickUp"),
  );
  await alteracao.getByRole("button", { name: "Revisar mudança", exact: true }).click();
  await releitura;
  const confirmacao = page.getByRole("dialog", { name: "Tarefa do ClickUp" });
  await confirmacao.getByRole("button", { name: "Concluir nos dois", exact: true }).click();
  await executarFila(page);
  await expect(confirmacao).toContainText("A alteração foi feita no ClickUp.");
  // O serviço apaga o conteúdo no fim: a janela continua dizendo o que foi mudado.
  await expect(confirmacao.getByRole("heading", { name: "Tarefa de exemplo" })).toBeVisible();
  await expect(confirmacao.getByText("Depois", { exact: false }).first()).toBeVisible();
});
