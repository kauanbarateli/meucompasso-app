import { expect, test } from "./casca.ts";

const externas = [
  { id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01", titulo: "Revisar proposta sintética" },
  { id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c02", titulo: "Conferir texto sintético" },
];

for (const tema of ["light", "dark"] as const) {
  for (const largura of [1440, 320]) {
    test(`janela de Tarefas abre, cria para amanhã e devolve o foco (${tema}, ${largura})`, async ({
      page,
      app,
      casca,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: largura, height: 900 });
      if (casca === "next") {
        await page.route("**/api/v1/consultas/listaDeTarefas*", (rota) =>
          rota.fulfill({
            json: {
              data: {
                tarefas: externas.map(({ id, titulo }) => ({
                  id,
                  version: 1,
                  title: titulo,
                  description: "",
                  due_on: null,
                  completed_at: null,
                  status: "open",
                  source: { id: "clickup", name: "ClickUp", original_status: "Aberta" },
                })),
              },
            },
          }),
        );
      }
      await app.abrir();
      if (casca === "memoria")
        await page.evaluate((tarefas) => {
          window.memoria.tarefasExternasDeProva = tarefas;
        }, externas);
      const acionador = page.getByRole("button", { name: "Tarefas de hoje", exact: true });
      await acionador.click();
      const resumo = page.getByRole("dialog", { name: "Tarefas", exact: true });
      await expect(resumo).toBeVisible();
      await expect(resumo.locator(".resumo-tarefas-lista > li")).toHaveCount(3);
      for (const tarefa of externas) await expect(resumo.getByText(tarefa.titulo)).toBeVisible();
      await expect(resumo.getByRole("button", { name: "Nova tarefa", exact: true })).toBeVisible();
      await resumo.getByRole("button", { name: "Adicionar para amanhã" }).click();
      const nova = page.getByRole("dialog", { name: "Nova tarefa" });
      await expect(nova.getByLabel("Prazo", { exact: true })).toHaveValue("amanha");
      await nova.getByLabel("O que você precisa fazer?").fill("Tarefa sintética para amanhã");
      await nova.getByRole("button", { name: "Salvar tarefa" }).click();
      const salva = page.getByRole("dialog", { name: "Tarefa salva" });
      await expect(salva).toContainText("Tarefa sintética para amanhã");
      await expect(salva).toContainText("Amanhã");
      await salva.getByRole("button", { name: "Voltar ao painel" }).click();
      await expect(salva).toHaveCount(0);
      await expect(acionador).toBeFocused();
    });
  }
}
