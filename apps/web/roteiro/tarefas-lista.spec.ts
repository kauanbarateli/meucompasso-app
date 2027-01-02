import { expect, test } from "./casca.ts";

test("desfazer uma conclusão devolve a pausa e mantém o desfazer em lote", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A cópia em memória fornece as situações iniciais.");
  await app.abrir();
  await page.evaluate(() => {
    window.memoria.tarefaDeOntem("Separar as amostras", { situacao: "paused" });
    window.memoria.tarefaDeOntem("Marcar a visita");
  });
  await page.locator('nav a[href="/tarefas"]').first().click();
  const lista = page.locator(".tarefas-lista");
  const linha = lista.locator(".tarefas-linha").filter({ hasText: "Separar as amostras" });
  const titulo = linha.getByRole("button", { name: "Separar as amostras", exact: true });
  await titulo.focus();
  await expect(linha.locator(".tarefas-situacao")).toHaveCSS("opacity", "1");
  await titulo.press("Shift+F10");
  await lista.getByRole("menuitem", { name: "Concluir", exact: true }).click();
  await expect(linha.getByRole("checkbox", { name: "Reabrir Separar as amostras" })).toBeChecked();
  await lista.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(linha.locator(".tarefas-etiqueta")).toHaveText("Pausada");
  for (const nome of ["Separar as amostras", "Marcar a visita"]) {
    await lista.getByLabel(`Selecionar ${nome}`, { exact: true }).click();
  }
  await lista.getByRole("button", { name: "Concluir selecionadas" }).click();
  await expect(lista.getByRole("status").filter({ hasText: "2 tarefas concluídas" })).toBeVisible();
  await lista.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(lista.getByRole("status").filter({ hasText: "2 tarefas desfeitas" })).toBeVisible();
  await expect(linha.locator(".tarefas-etiqueta")).toHaveText("Pausada");
});

test("os controles cabem em uma linha e o menu dá acesso às ações em tela pequena", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A origem externa é sintética.");
  test.setTimeout(30000);
  await app.abrir();
  await page.evaluate(() => {
    window.memoria.tarefaDaWeb("Revisar o orçamento", "open", "14:30");
    window.memoria.tarefaDeOntem("Preparar o roteiro", { prazo: "amanha" });
    window.memoria.tarefasExternasDeProva = [
      { id: "01990000-0000-7000-8000-000000000022", titulo: "Confirmar a data da visita" },
    ];
  });
  await page.locator('nav a[href="/tarefas"]').first().click();
  const lista = page.locator(".tarefas-lista");
  await expect(lista.locator(".tarefas-procedencia")).toHaveText("ClickUp");
  const grupo = lista.getByRole("group", { name: "Período", exact: true });
  const hoje = lista.getByRole("button", { name: "Hoje", exact: true });
  const periodo = lista.getByRole("combobox", { name: "Período", exact: true });
  if (await hoje.isVisible()) await hoje.click();
  else await periodo.selectOption("hoje");
  await expect(lista.locator(".tarefas-linha")).toHaveCount(1);
  await expect(lista.getByText("Revisar o orçamento", { exact: true })).toBeVisible();
  if (await hoje.isVisible())
    await lista.getByRole("button", { name: "Todas", exact: true }).click();
  else await periodo.selectOption("");
  await expect(lista.locator(".tarefas-linha")).toHaveCount(3);
  for (const cor of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: cor, reducedMotion: "reduce" });
    for (const width of [1660, 1440, 1280, 1024, 900, 820, 768, 720, 540, 420, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      if (width === 1660) {
        await expect(grupo).toBeVisible();
        await expect(grupo.getByRole("button", { name: "Hoje", exact: true })).toBeVisible();
      }
      if (width === 320) await expect(periodo).toBeVisible();
      const dimensoes = await lista.evaluate((area) => {
        const controles = area.querySelector(".tarefas-barra");
        if (!controles) throw new Error("Barra ausente.");
        return {
          pagina: document.documentElement.scrollWidth,
          barra: controles.scrollWidth - controles.clientWidth,
          altura: controles.clientHeight,
        };
      });
      expect(dimensoes.pagina, `${cor} ${width}`).toBeLessThanOrEqual(width);
      expect(dimensoes.barra, `${cor} ${width}`).toBeLessThanOrEqual(1);
      expect(dimensoes.altura).toBeLessThanOrEqual(54);
    }
  }
  for (const name of ["Lista", "Quadro"])
    await expect(lista.getByRole("button", { name, exact: true })).toBeInViewport();
  await periodo.selectOption("proximas");
  await expect(lista.getByText("Preparar o roteiro", { exact: true })).toBeVisible();
  await expect(lista.locator(".tarefas-linha")).toHaveCount(1);
  const filtros = lista.getByRole("button", { name: /^Filtros,/ });
  await filtros.click();
  await lista.getByLabel("Situação", { exact: true }).selectOption("open");
  await page.keyboard.press("Escape");
  await expect(filtros).toBeFocused();
  await expect(filtros).toHaveAccessibleName("Filtros, 1 ativo");
  await lista.getByRole("button", { name: "Menu da tarefa Revisar o orçamento" }).click();
  await expect(lista.getByRole("menuitem", { name: "Concluir", exact: true })).toBeVisible();
});

test("a recusa ao reler tira as tarefas da tela", async ({ app, page, casca }) => {
  test.skip(casca !== "memoria", "Recusa simulada na leitura seguinte.");
  await app.abrir();
  await app.tarefaDeOntem("Revisar o calendário");
  await page.locator('nav a[href="/tarefas"]').first().click();
  const lista = page.locator(".tarefas-lista");
  await expect(lista.locator(".tarefas-linha")).toHaveCount(1);
  await page.evaluate(() => {
    window.memoria.falhaDeListar = "sem_permissao";
    window.dispatchEvent(new Event("focus"));
  });
  await expect(lista.getByRole("alert")).toContainText("Você não tem permissão");
  await expect(lista.locator(".tarefas-linha")).toHaveCount(0);
  await expect(lista.getByRole("button", { name: "Nova tarefa" })).toBeDisabled();
});

test("desfazer repõe na lista filtrada a tarefa que ficou para amanhã", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "O prazo de amanhã é sintético.");
  await app.abrir();
  await page.evaluate(() => window.memoria.tarefaDeOntem("Reservar a sala", { prazo: "amanha" }));
  await page.locator('nav a[href="/tarefas"]').first().click();
  const lista = page.locator(".tarefas-lista");
  const filtros = lista.getByRole("button", { name: /^Filtros,/ });
  if (await filtros.isVisible()) await filtros.click();
  await lista.getByLabel("Situação", { exact: true }).selectOption("open");
  if (await filtros.isVisible()) await page.keyboard.press("Escape");
  const tarefa = lista.getByRole("checkbox", { name: "Concluir Reservar a sala" });
  await tarefa.click();
  await expect(lista.locator(".tarefas-linha")).toHaveCount(0);
  await lista.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(tarefa).toBeVisible();
  await expect(tarefa).not.toBeChecked();
});
