import { expect, test } from "./casca.ts";

const bloco = (page: import("@playwright/test").Page, nome: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: nome, exact: true }) });

for (const tema of ["light", "dark"] as const) {
  for (const largura of [1440, 320]) {
    test(`ordem inicial nos dois temas e larguras: ${tema}, ${largura}`, async ({ page, app }) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      // O panorama põe as cinco seções de resumo antes da agenda e das tarefas.
      const nomes = [
        ...(largura === 1440 ? ["Projetos", "Seu dia"] : ["Seu dia", "Projetos"]),
        "Finanças",
        "Leitura atual",
        "Hábitos",
        "Agenda",
        "Tarefas de hoje",
      ];
      // Compare os blocos na posição de repouso, sem misturar quadros da entrada.
      await expect(bloco(page, "Projetos")).toBeVisible();
      const blocks = page.locator(".painel-blocos [data-bloco]");
      await expect
        .poll(() =>
          blocks.evaluateAll((items) => items.some((item) => item.getAnimations().length)),
        )
        .toBe(false);
      const posicoes = [];
      for (const nome of nomes) {
        const alvo = bloco(page, nome);
        await expect(alvo).toBeVisible();
        const posicao = await alvo.boundingBox();
        if (!posicao) throw new Error(`Bloco ${nome} sem posição.`);
        posicoes.push(posicao);
      }
      const [projetos, dia, financas, leitura, habitos, agenda, tarefas] = posicoes;
      if (!tarefas || !agenda || !financas || !leitura || !projetos || !habitos || !dia)
        throw new Error("Falta posição de bloco.");
      if (largura === 1440) {
        expect(dia.x).toBeGreaterThan(projetos.x);
        expect(dia.y).toBeCloseTo(projetos.y, 0);
        expect(financas.y).toBeGreaterThan(projetos.y);
        expect(leitura.x).toBeGreaterThan(financas.x);
        expect(habitos.x).toBeGreaterThan(leitura.x);
        expect(habitos.y).toBeCloseTo(financas.y, 0);
        expect(agenda.y).toBeGreaterThan(habitos.y);
        expect(tarefas.y).toBeGreaterThan(agenda.y);
        for (const caixa of posicoes.slice(0, 5)) expect(caixa.y + 52).toBeLessThan(900);
      } else {
        for (let i = 1; i < posicoes.length; i++)
          expect(posicoes[i]?.y).toBeGreaterThan(posicoes[i - 1]?.y ?? 0);
      }
    });
  }
}

test("Agenda vazia abre a janela de novo compromisso", async ({ page, app }) => {
  await app.abrir();
  await bloco(page, "Agenda").getByRole("button", { name: "Adicionar compromisso" }).click();
  await expect(page.getByRole("dialog", { name: "Novo evento" })).toBeVisible();
});

test("Finanças vazia convida e abre o cadastro de conta", async ({ page, app }) => {
  await app.abrir();
  const financas = bloco(page, "Finanças");
  await expect(financas.getByText("Qual é a próxima conta?")).toBeVisible();
  await financas.getByRole("button", { name: "Adicionar conta", exact: true }).last().click();
  await expect(page.getByRole("dialog", { name: "Adicionar conta" })).toBeVisible();
});

test("Leitura vazia identifica a seção e abre o cadastro de livro", async ({ page, app }) => {
  await app.abrir();
  const leitura = bloco(page, "Leitura atual");
  await expect(leitura.getByText("Qual livro você está lendo?")).toBeVisible();
  await leitura.getByRole("button", { name: "Adicionar livro", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Adicionar livro" })).toBeVisible();
});

test("a sugestão da tarefa abre a reserva existente", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética para reservar");
  await page.reload();
  const tarefas = bloco(page, "Tarefas de hoje");
  await expect(tarefas).toContainText("0 de 1 concluída");
  await tarefas.getByRole("button", { name: "Reservar um horário", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Reservar tempo" })).toBeVisible();
});

test("o convite de conexões abre os Ajustes", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Configurar conexões" }).click();
  await expect(page).toHaveURL(/\/ajustes\/conexoes/);
});

test("mover e ocultar no primeiro acesso conserva o panorama após recarregar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  let janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Descer Projetos" }).click();
  await janela
    .getByRole("listitem")
    .filter({ hasText: "Tarefas de hoje" })
    .getByRole("checkbox")
    .uncheck();
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await page.reload();
  const ordem = page.locator('.painel.panorama [data-bloco]:not([data-bloco="dia"])');
  await expect(ordem.first()).toHaveAttribute("data-bloco", "financas");
  await expect(ordem.nth(1)).toHaveAttribute("data-bloco", "projetos");
  await expect(page.locator('[data-bloco="tarefas"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await expect(janela.getByRole("listitem").first()).toContainText("Finanças");
  await janela.getByRole("button", { name: "Voltar à minha arrumação" }).click();
  await expect(page.locator('.painel-coluna [data-bloco="tarefas"]')).toBeVisible();
});
