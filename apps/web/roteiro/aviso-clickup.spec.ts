import { expect, test } from "./casca.ts";

test("com o ClickUp sem responder, a lista e o Painel avisam, e tentar de novo tira o aviso", async ({
  app,
  casca,
  page,
}) => {
  test.skip(casca !== "next", "A prova muda a resposta do serviço web.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa própria sintética");
  // O catálogo travado é provado no teste de banco; aqui, o que a tela faz com a resposta.
  let fora = true;
  await page.route("**/api/v1/consultas/{listaDeTarefas,tarefasDeHoje}*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    if (fora && corpo.data) corpo.data.indisponiveis = ["clickup"];
    await rota.fulfill({ response: resposta, json: corpo });
  });
  const aviso = page.getByText("ClickUp indisponível", { exact: true });
  const propria = page.getByText("Tarefa própria sintética", { exact: true }).first();
  for (const tela of ["Tarefas", "Painel"]) {
    fora = true;
    await page.getByRole("link", { name: tela, exact: true }).first().click();
    await expect(aviso).toBeVisible();
    await expect(propria).toBeVisible();
    fora = false;
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(aviso).toHaveCount(0);
    await expect(propria).toBeVisible();
  }
});
