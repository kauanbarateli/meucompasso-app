import { expect, test } from "./casca.ts";

test("mostra três prioridades, conclui, repõe e desfaz sem recarregar", async ({ page, app }) => {
  await app.abrir();
  await expect(page.getByText("Nenhuma prioridade para hoje.")).toBeVisible();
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

test("sem prioridades, Seu dia ocupa o mesmo lugar junto a Projetos", async ({ page, app }) => {
  await app.abrir();
  await page.mouse.move(0, 0);
  const soltar = await app.segurarSeuDia();
  await page.reload();
  await expect(page.getByText("Carregando prioridades…")).toBeVisible();
  await soltar();
  await expect(page.locator(".seu-dia-reservado")).toHaveCount(1);
  await expect(page.getByText("Nenhuma prioridade para hoje.")).toBeVisible();
  const tarefas = page.locator("section", {
    has: page.getByRole("heading", { name: "Tarefas de hoje" }),
  });
  await expect(tarefas.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  // A primeira linha do panorama substitui as tarefas junto ao cabeçalho.
  const diferenca = await page.locator(".panorama .painel-blocos").evaluate((primeiro) => {
    const painel = primeiro.closest(".painel");
    const cabecalho = document.querySelector(".painel-cabecalho");
    if (!painel || !cabecalho) throw new Error("Painel ou cabeçalho ausente.");
    const fimDoCabecalho = cabecalho.getBoundingClientRect().bottom;
    const distancia = primeiro.getBoundingClientRect().top - fimDoCabecalho;
    const espacamento =
      painel.getBoundingClientRect().top -
      fimDoCabecalho +
      Number.parseFloat(getComputedStyle(painel).paddingTop);
    return Math.abs(distancia - espacamento);
  });
  expect(diferenca).toBeLessThanOrEqual(1);
});

test("a conclusão da última prioridade não desloca o alvo sob o ponteiro", async ({
  page,
  app,
}) => {
  await app.abrir();
  await app.tarefaDeOntem("Única sintética");
  await page.reload();
  const seuDia = page.locator("section", {
    has: page.getByRole("heading", { name: "Seu dia" }),
  });
  await expect(seuDia.getByRole("checkbox", { name: "Concluir Única sintética" })).toBeVisible();
  await expect(seuDia.getByText("Carregando prioridades…")).toHaveCount(0);
  const hoje = page.locator("section", {
    has: page.getByRole("heading", { name: "Tarefas de hoje" }),
  });
  const caixa = hoje.getByRole("checkbox", { name: "Única sintética" });
  await caixa.scrollIntoViewIfNeeded();
  const alvo = await caixa.locator("xpath=ancestor::label").boundingBox();
  if (!alvo) throw new Error("Caixa sem área de clique.");
  const x = alvo.x + alvo.width / 2;
  const y = alvo.y + alvo.height / 2;
  await page.mouse.move(x, y);
  await app.enviando(() => page.mouse.click(x, y));
  await expect(caixa).toBeChecked();
  await app.enviando(() => page.mouse.click(x, y));
  await expect(caixa).not.toBeChecked();
});

test("uma fonte lenta não desloca a prioridade já carregada", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "O roteiro segura a consulta da Agenda na API real.");
  await app.abrir();
  await app.tarefaDeOntem("Prioridade antes da Agenda");
  let liberar = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/agendaDoSeuDia**", async (rota) => {
    await espera;
    await rota.continue();
  });
  try {
    await page.reload();
    const seuDia = page.locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) });
    const prioridade = seuDia.getByRole("checkbox", {
      name: "Concluir Prioridade antes da Agenda",
    });
    await expect(prioridade).toBeVisible();
    await prioridade.scrollIntoViewIfNeeded();
    await expect(seuDia.getByText("Carregando prioridades…")).toBeAttached();
    const alvo = prioridade.locator("xpath=ancestor::label");
    const antes = await alvo.boundingBox();
    if (!antes) throw new Error("Prioridade sem área de clique.");
    liberar();
    await expect(seuDia.getByText("Carregando prioridades…")).toHaveCount(0);
    const depois = await alvo.boundingBox();
    if (!depois) throw new Error("Prioridade desapareceu depois da Agenda.");
    expect(Math.abs(depois.y - antes.y)).toBeLessThanOrEqual(1);
    await app.enviando(() =>
      page.mouse.click(antes.x + antes.width / 2, antes.y + antes.height / 2),
    );
    await expect(seuDia.getByRole("button", { name: "Desfazer" })).toBeVisible();
  } finally {
    liberar();
  }
});

test("concluir em Seu dia mantém foco em um controle utilizável", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Prioridade sintética");
  await page.reload();
  const bloco = page.locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) });
  const caixa = bloco.getByRole("checkbox", { name: "Concluir Prioridade sintética" });
  await caixa.focus();
  await app.enviando(() => page.keyboard.press("Space"));
  const aviso = bloco.getByRole("status").filter({ hasText: "Tarefa concluída." });
  await expect(aviso).toHaveText("Tarefa concluída.");
  await expect(aviso.getByRole("button")).toHaveCount(0);
  await expect(bloco.getByRole("button", { name: "Desfazer" })).toBeFocused();
});

test("a chegada de Seu dia não desloca Tarefas de hoje", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Prioridade atrasada sintética");
  const soltar = await app.segurarSeuDia();
  await page.reload();
  const seuDia = page.locator("section", {
    has: page.getByRole("heading", { name: "Seu dia" }),
  });
  const hoje = page.locator("section", {
    has: page.getByRole("heading", { name: "Tarefas de hoje" }),
  });
  await expect(seuDia.getByText("Carregando prioridades…")).toBeVisible();
  const modelo = page.locator(".seu-dia-modelo");
  await expect(modelo).toHaveAttribute("aria-hidden", "true");
  await expect(modelo.locator("h1, h2, h3, h4, h5, h6, [role=heading]")).toHaveCount(0);
  const alturaDoModelo = await modelo.evaluate(
    (elemento) => elemento.getBoundingClientRect().height,
  );
  expect(alturaDoModelo).toBeGreaterThan(0);
  await expect(
    modelo.locator(
      "button:not(:disabled), input:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])",
    ),
  ).toHaveCount(0);
  await expect(hoje.getByRole("checkbox", { name: "Prioridade atrasada sintética" })).toBeVisible();
  const antes = await hoje.boundingBox();
  if (!antes) throw new Error("Tarefas de hoje sem posição antes da resposta.");
  await soltar();
  await expect(
    seuDia.getByRole("checkbox", { name: "Concluir Prioridade atrasada sintética" }),
  ).toBeVisible();
  await expect(seuDia.getByText("Carregando prioridades…")).toHaveCount(0);
  const medidaDoBloco = await seuDia.boundingBox();
  if (!medidaDoBloco) throw new Error("Seu dia sem medida.");
  expect(Math.abs(alturaDoModelo - medidaDoBloco.height)).toBeLessThanOrEqual(1);
  const depois = await hoje.boundingBox();
  if (!depois) throw new Error("Tarefas de hoje sem posição depois da resposta.");
  expect(Math.abs(depois.y - antes.y)).toBeLessThanOrEqual(1);
});

for (const largura of [320, 375, 1440]) {
  test(`Seu dia e Leitura mantêm a altura ao receber uma resposta vazia em ${largura} px`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A prova segura duas leituras independentes da API.");
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    const liberarDia = await app.segurarSeuDia();
    let liberarLivro = () => {};
    const espera = new Promise<void>((resolver) => {
      liberarLivro = resolver;
    });
    await page.route("**/api/v1/consultas/leituraAtual**", async (rota) => {
      await espera;
      await rota.continue();
    });
    const dia = page.locator('.panorama [data-bloco="dia"]');
    const leitura = page.locator(".panorama .biblioteca-painel");
    const medir = async () => ({
      dia: await dia.evaluate((el) => el.getBoundingClientRect().height),
      leitura: await leitura.evaluate((el) => el.getBoundingClientRect().height),
    });
    try {
      await page.reload();
      await expect(dia.getByText("Carregando prioridades…")).toBeVisible();
      await expect(leitura.locator(".esqueleto")).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const antes = await medir();
      await liberarDia();
      await expect(dia.getByText("Nenhuma prioridade para hoje.")).toBeVisible();
      expect(await medir()).toEqual(antes);
      liberarLivro();
      await expect(leitura.getByText("Qual livro você está lendo?")).toBeVisible();
      expect(await medir()).toEqual(antes);
    } finally {
      await liberarDia();
      liberarLivro();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}
