import { ENDERECOS } from "../telas/enderecos.ts";
import { abrirDestino } from "./abrir-destino.ts";
import { cartaoDaNota, expect, test } from "./casca.ts";

test("seleciona tarefas por ponteiro e teclado, conclui e desfaz", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Primeira tarefa sintética do lote");
  await app.tarefaDeOntem("Segunda tarefa sintética do lote");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByLabel("Selecionar Primeira tarefa sintética do lote").click();
  const outra = page.getByRole("button", { name: "Segunda tarefa sintética do lote", exact: true });
  await outra.focus();
  await page.keyboard.press("ControlOrMeta+Space");
  await expect(
    page.getByRole("status").filter({ hasText: "2 tarefas selecionadas" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Concluir selecionadas" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 tarefas concluídas" })).toBeVisible();
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 tarefas desfeitas" })).toBeVisible();
  await expect(page.locator("button[data-tarefa]:focus")).toHaveCount(1);
  await expect(
    page.getByRole("checkbox", { name: "Concluir Primeira tarefa sintética do lote" }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Concluir Segunda tarefa sintética do lote" }),
  ).not.toBeChecked();
});

test("lote de 50 lista as tarefas recusadas no meio", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A recusa é simulada na API da casca Next.");
  test.setTimeout(120_000);
  await app.abrir();
  for (let n = 0; n < 50; n++)
    await app.tarefaDeOntem(`Lote sintético ${String(n).padStart(2, "0")}`);
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const caixas = page.locator('input[aria-label^="Selecionar Lote sintético"]');
  await expect(caixas).toHaveCount(50);
  await caixas.first().click();
  await caixas.last().click({ modifiers: ["Shift"] });
  await expect(
    page.getByRole("status").filter({ hasText: "50 tarefas selecionadas" }),
  ).toBeVisible();
  let tentativas = 0;
  await page.route("**/api/v1/comandos", async (rota) => {
    const pedido = rota.request().postDataJSON();
    if (pedido.command !== "concluirTarefa") return rota.continue();
    tentativas++;
    if (tentativas === 17 || tentativas === 31)
      return rota.fulfill({
        json: {
          receipt: {
            operation_id: pedido.operation_id,
            entity_id: pedido.entity_id,
            result: "conflict",
            code: null,
            message: "Mudou em outro lugar.",
            version: pedido.observed_version,
            change_number: null,
          },
        },
      });
    return rota.continue();
  });
  await page.getByRole("button", { name: "Concluir selecionadas" }).click();
  const resultado = page.getByRole("status").filter({ hasText: "48 tarefas concluídas" });
  await expect(resultado).toBeVisible();
  await expect(resultado.getByRole("listitem")).toHaveCount(2);
  await expect(resultado.getByRole("listitem").first()).toContainText("Lote sintético");
});

test("excluir em lote pede a confirmação com a quantidade", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética para excluir uma");
  await app.tarefaDeOntem("Tarefa sintética para excluir duas");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByLabel("Selecionar Tarefa sintética para excluir uma").click();
  await page.getByLabel("Selecionar Tarefa sintética para excluir duas").click();
  await page.getByRole("button", { name: "Excluir selecionadas" }).click();
  const confirmacao = page.getByRole("dialog", { name: "Excluir tarefas" });
  await expect(confirmacao).toContainText("2 tarefas");
  await confirmacao.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByLabel("Selecionar Tarefa sintética para excluir uma")).toBeVisible();
});

test("arquiva e devolve notas selecionadas", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Notas gravam no serviço.");
  await app.abrir();
  await abrirDestino(page, ENDERECOS.notas);
  for (const nome of ["Primeira nota sintética", "Segunda nota sintética"]) {
    await page.getByRole("button", { name: "Nova nota rápida" }).click();
    const janela = page.getByRole("dialog", { name: "Nova nota" });
    await janela.getByLabel("Anotação").fill(nome);
    await janela.getByRole("button", { name: "Salvar" }).click();
    await expect(janela).toHaveCount(0);
    await expect(page.getByLabel(`Selecionar ${nome}`)).toBeVisible();
  }
  await page.getByLabel("Selecionar Primeira nota sintética").click();
  await expect(page.getByRole("status").filter({ hasText: "1 nota selecionada" })).toHaveText(
    "1 nota selecionada",
  );
  await page.getByLabel("Selecionar Segunda nota sintética").click();
  await page.getByRole("button", { name: "Arquivar selecionadas" }).click();
  const resultado = page.getByRole("status").filter({ hasText: "2 notas arquivadas" });
  await expect(resultado).toBeVisible();
  await expect(resultado.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 notas desfeitas" })).toBeVisible();
  await expect(page.getByLabel("Selecionar Primeira nota sintética")).toBeVisible();
  await expect(page.getByLabel("Selecionar Segunda nota sintética")).toBeVisible();
});

test("arquiva e devolve projetos selecionados", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Projetos gravam no serviço.");
  await app.abrir();
  for (const nome of ["Primeiro projeto sintético", "Segundo projeto sintético"]) {
    const resposta = await page.request.post("/api/v1/comandos", {
      headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        command: "criarProjeto",
        operation_id: crypto.randomUUID(),
        entity_id: crypto.randomUUID(),
        observed_version: null,
        after: null,
        changes: { name: { next: nome } },
        created_at: new Date().toISOString(),
      },
    });
    expect((await resposta.json()).receipt.result).toBe("applied");
  }
  await page.locator(`a[href="${ENDERECOS.projetos}"]`).first().click();
  await page.getByLabel("Selecionar Primeiro projeto sintético").click();
  const contagem = page.getByRole("status").filter({ hasText: "1 projeto selecionado" });
  await expect(contagem).toHaveText("1 projeto selecionado");
  await expect(contagem.getByRole("button")).toHaveCount(0);
  const excluir = page.getByRole("button", { name: "Excluir selecionados" });
  await expect(excluir).toHaveClass(/botao--contorno/);
  await excluir.press("Enter");
  const janela = page.getByRole("dialog", { name: "Excluir projeto", exact: true });
  await expect(janela).toContainText("1 projeto.");
  await janela.getByRole("button", { name: "Cancelar" }).press("Enter");
  await expect(excluir).toBeFocused();
  await page.getByLabel("Selecionar Segundo projeto sintético").click();
  await page.getByRole("button", { name: "Arquivar selecionados" }).click();
  const resultado = page.getByRole("status").filter({ hasText: "2 projetos arquivados" });
  await expect(resultado).toBeVisible();
  await expect(resultado.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 projetos desfeitos" })).toBeVisible();
  await expect(page.getByLabel("Selecionar Primeiro projeto sintético")).toBeVisible();
  await expect(page.getByLabel("Selecionar Segundo projeto sintético")).toBeVisible();
});

test("menu de contexto abre pelo teclado e devolve o foco", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética do menu");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const tarefa = page.getByRole("button", { name: "Tarefa sintética do menu", exact: true });
  await expect(
    tarefa.locator("xpath=ancestor::li[1]").locator('[data-comando="tarefas.concluir"]'),
  ).toHaveCount(1);
  await tarefa.focus();
  await page.keyboard.press("Shift+F10");
  await expect(
    page.getByRole("menu", { name: "Menu da tarefa Tarefa sintética do menu" }),
  ).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(tarefa).toBeFocused();
});

test("desfazer devolve a coluna e deixa a tarefa perto do vizinho anterior", async ({
  page,
  app,
}) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética a mover");
  await app.tarefaDeOntem("Vizinha sintética");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  const fazer = page.locator('[data-coluna-quadro="open"]');
  const andamento = page.locator('[data-coluna-quadro="in_progress"]');
  await fazer.getByLabel("Selecionar Tarefa sintética a mover").click();
  await page.getByLabel("Mover para").selectOption("in_progress");
  await page.getByRole("button", { name: "Mover selecionadas" }).click();
  await expect(
    andamento.getByRole("button", { name: "Tarefa sintética a mover", exact: true }),
  ).toBeVisible();
  const resultado = page.getByRole("status").filter({ hasText: "1 tarefa movida" });
  await expect(resultado).toBeVisible();
  await expect(resultado.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(
    fazer.getByRole("button", { name: "Tarefa sintética a mover", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "1 movimento desfeito" })).toBeVisible();
});

test("desfazer informa a última situação quando a etapa seguinte é recusada", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A recusa é simulada na API da casca Next.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética em andamento");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await app.enviando(async () => {
    await page.getByLabel("Ações de Tarefa sintética em andamento").selectOption("Iniciar");
  });
  // O filtro de situação também tem "Em andamento", numa opção que não fica à vista.
  await expect(
    page
      .locator(".tarefas-linha")
      .filter({ hasText: "Tarefa sintética em andamento" })
      .locator(".tarefas-etiqueta"),
  ).toHaveText("Em andamento");
  await page.getByLabel("Selecionar Tarefa sintética em andamento").click();
  await page.getByRole("button", { name: "Concluir selecionadas" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 tarefa concluída" })).toBeVisible();
  await page.route("**/api/v1/comandos", async (rota) => {
    const pedido = rota.request().postDataJSON();
    if (pedido.command !== "iniciarTarefa") return rota.continue();
    return rota.fulfill({
      json: {
        receipt: {
          operation_id: pedido.operation_id,
          entity_id: pedido.entity_id,
          result: "conflict",
          code: null,
          message: "Mudou em outro lugar.",
          version: pedido.observed_version,
          change_number: null,
        },
      },
    });
  });
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "última situação confirmada: A fazer" }),
  ).toBeVisible();
});

test("o resultado do lote continua visível ao trocar de tela", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A resposta é retida na API da casca Next.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética em trânsito");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByLabel("Selecionar Tarefa sintética em trânsito").click();
  const soltar = await app.segurarEnvio();
  await page.getByRole("button", { name: "Concluir selecionadas" }).click();
  const progresso = page.getByRole("complementary", { name: "Andamento dos lotes" });
  await expect(progresso).toContainText("envio em andamento");
  await abrirDestino(page, ENDERECOS.notas);
  await soltar();
  await expect(progresso).toContainText("1 de 1 processado");
});

test("desfazer devolve as situações em andamento e pausada", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Em andamento sintética");
  await app.tarefaDeOntem("Pausada sintética");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  for (const nome of ["Em andamento sintética", "Pausada sintética"]) {
    await app.enviando(async () => {
      await page.getByLabel(`Ações de ${nome}`).selectOption("Iniciar");
    });
    await expect(page.locator(".tarefas-linha").filter({ hasText: nome })).toContainText(
      "Em andamento",
    );
  }
  await app.enviando(async () => {
    await page.getByLabel("Ações de Pausada sintética").selectOption("Pausar");
  });
  await expect(
    page.locator(".tarefas-linha").filter({ hasText: "Pausada sintética" }),
  ).toContainText("Pausada");
  await page.getByLabel("Selecionar Em andamento sintética").click();
  await page.getByLabel("Selecionar Pausada sintética").click();
  await page.getByRole("button", { name: "Concluir selecionadas" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 tarefas concluídas" })).toBeVisible();
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 tarefas desfeitas" })).toBeVisible();
  await expect(
    page.locator(".tarefas-linha").filter({ hasText: "Em andamento sintética" }),
  ).toContainText("Em andamento");
  await expect(
    page.locator(".tarefas-linha").filter({ hasText: "Pausada sintética" }),
  ).toContainText("Pausada");
});

test("mover notas e desfazer devolve cada uma ao caderno anterior", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "Notas gravam no serviço.");
  await app.abrir();
  const criado = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "criarCaderno",
      operation_id: crypto.randomUUID(),
      entity_id: crypto.randomUUID(),
      observed_version: null,
      after: null,
      changes: { name: { next: "Caderno sintético" } },
      created_at: new Date().toISOString(),
    },
  });
  expect((await criado.json()).receipt.result).toBe("applied");
  await abrirDestino(page, ENDERECOS.notas);
  for (const nome of ["Nota de teste A", "Nota de teste B"]) {
    await page.getByRole("button", { name: "Nova nota rápida" }).click();
    const janela = page.getByRole("dialog", { name: "Nova nota" });
    await janela.getByLabel("Anotação").fill(nome);
    await janela.getByRole("button", { name: "Salvar" }).click();
    await expect(janela).toHaveCount(0);
    await expect(page.getByLabel(`Selecionar ${nome}`)).toBeVisible();
  }
  await page.getByLabel("Selecionar Nota de teste A").click();
  await page.getByLabel("Selecionar Nota de teste B").click();
  // O rótulo envolve a caixa, e o texto dele inclui as opções: a busca é pelo nome da caixa.
  await page
    .getByRole("combobox", { name: "Destino" })
    .selectOption({ label: "Caderno sintético" });
  await page.getByRole("button", { name: "Mover selecionadas" }).click();
  const resultado = page.getByRole("status").filter({ hasText: "2 notas movidas" });
  await expect(resultado).toBeVisible();
  await expect(resultado.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 notas desfeitas" })).toBeVisible();
  // Os cartões também dizem o caderno: só a linha do caderno começa por esse nome.
  await page.getByRole("button", { name: /^Notas rápidas/ }).click();
  await expect(page.getByLabel("Selecionar Nota de teste A")).toBeVisible();
  await expect(page.getByLabel("Selecionar Nota de teste B")).toBeVisible();
});

test("Command e intervalo pelo teclado ampliam a seleção e Escape a limpa", async ({
  page,
  app,
}) => {
  await app.abrir();
  for (const titulo of ["Seleção sintética A", "Seleção sintética B", "Seleção sintética C"])
    await app.tarefaDeOntem(titulo);
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const botoes = page.locator("button[data-tarefa]").filter({ hasText: "Seleção sintética" });
  await expect(botoes).toHaveCount(3);
  await botoes.nth(0).click({ modifiers: ["Meta"] });
  await botoes.nth(1).click({ modifiers: ["Meta"] });
  await expect(
    page.getByRole("status").filter({ hasText: "2 tarefas selecionadas" }),
  ).toBeVisible();
  await botoes.nth(1).focus();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(
    page.getByRole("status").filter({ hasText: "2 tarefas selecionadas" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("status").filter({ hasText: "tarefas selecionadas" })).toHaveCount(0);
});

test("na linha da tarefa, Espaço e Enter abrem, e a seleção é na caixa ou com Command", async ({
  page,
  app,
}) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética do teclado");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  // A página que sai continua na tela por um instante, inerte, e o Painel tem uma linha com o
  // mesmo nome.
  await expect(page.getByRole("heading", { name: "Tarefas", level: 1 })).toBeVisible();
  const linha = page.getByRole("button", { name: "Tarefa sintética do teclado", exact: true });
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const marcadas = page.getByRole("status").filter({ hasText: "1 tarefa selecionada" });
  for (const tecla of ["Space", "Enter"]) {
    await linha.focus();
    await page.keyboard.press(tecla);
    await expect(folha).toBeVisible();
    await expect(marcadas).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(folha).toHaveCount(0);
  }
  await linha.focus();
  await page.keyboard.press("ControlOrMeta+Space");
  await expect(marcadas).toBeVisible();
  await expect(folha).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Selecionar Tarefa sintética do teclado" }).focus();
  await page.keyboard.press("Space");
  await expect(marcadas).toHaveCount(0);
  // O nome do menu é só o do botão das opções: o grupo em volta da linha não o repete.
  await expect(page.getByRole("group", { name: /Menu da tarefa/ })).toHaveCount(0);
});

test("fechar a folha não tira o foco que já foi para a caixa", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética da caixa");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await expect(page.getByRole("heading", { name: "Tarefas", level: 1 })).toBeVisible();
  const folha = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const caixa = page.getByRole("checkbox", { name: "Selecionar Tarefa sintética da caixa" });
  await page.getByRole("button", { name: "Tarefa sintética da caixa", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(folha).toBeVisible();
  // O aviso de que o diálogo fechou chega depois do fechamento. Aqui o foco já mudou quando ele
  // chega, e a caixa ainda está aparecendo.
  await caixa.evaluate(
    (alvo: HTMLElement) =>
      new Promise<void>((pronto) => {
        const aberta = document.querySelector("dialog[open]") as HTMLDialogElement;
        aberta.addEventListener("close", () => setTimeout(pronto), { once: true });
        aberta.close();
        alvo.focus();
      }),
  );
  await expect(folha).toHaveCount(0);
  await expect(caixa).toBeFocused();
  await page.keyboard.press("Space");
  await expect(caixa).toBeChecked();
  await page.keyboard.press("Space");
  await expect(caixa).not.toBeChecked();
  await expect(folha).toHaveCount(0);
});

test("pelo teclado, concluir e reabrir mantêm o foco na caixa", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética da caixa");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await expect(page.getByRole("heading", { name: "Tarefas", level: 1 })).toBeVisible();
  const concluir = page.getByRole("checkbox", { name: "Concluir Tarefa sintética da caixa" });
  const reabrir = page.getByRole("checkbox", { name: "Reabrir Tarefa sintética da caixa" });
  await concluir.focus();
  for (let volta = 0; volta < 3; volta++) {
    await page.keyboard.press("Space");
    await expect(reabrir).toBeChecked();
    await expect(reabrir).toBeFocused();
    await page.keyboard.press("Space");
    await expect(concluir).not.toBeChecked();
    await expect(concluir).toBeFocused();
  }
  // Com a gravação em curso, o segundo toque não se soma nem tira o foco da caixa.
  const soltar = await app.segurarEnvio();
  await page.keyboard.press("Space");
  await page.keyboard.press("Space");
  await soltar();
  await expect(reabrir).toBeChecked();
  await expect(reabrir).toBeFocused();
  await page.keyboard.press("Space");
  await expect(concluir).not.toBeChecked();
  await expect(concluir).toBeFocused();
});

test("no cartão da nota, o Espaço abre a nota em vez de marcar", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "Notas gravam no serviço.");
  await app.abrir();
  await abrirDestino(page, ENDERECOS.notas);
  await page.getByRole("button", { name: "Nova nota rápida" }).click();
  const janela = page.getByRole("dialog", { name: "Nova nota" });
  await janela.getByLabel("Anotação").fill("Nota sintética do teclado");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  const cartao = cartaoDaNota(page, "Nota sintética do teclado");
  await cartao.focus();
  await page.keyboard.press("ControlOrMeta+Space");
  await expect(
    page.getByRole("checkbox", { name: "Selecionar Nota sintética do teclado" }),
  ).toBeChecked();
  await expect(page.getByRole("textbox", { name: "Texto da nota" })).toHaveCount(0);
  await cartao.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("textbox", { name: "Texto da nota" })).toBeVisible();
});

test("a barra deixa espaço entre a contagem e os botões, inclusive em tela estreita", async ({
  page,
  app,
}) => {
  await app.abrir();
  await app.tarefaDeOntem("Preparar o papel");
  await page.reload();
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByLabel("Selecionar Preparar o papel").press("Space");
  const barra = page.locator(".tarefas-lista .barra-lote");
  await expect(barra.getByRole("status")).toHaveText("1 tarefa selecionada");
  await expect(barra.getByRole("button")).toHaveCount(3);
  for (const width of [390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const distancias = await barra.evaluate((elemento) => {
      const area = elemento.getBoundingClientRect();
      const itens = [...elemento.querySelectorAll('[role="status"],button')].map((item) =>
        item.getBoundingClientRect(),
      );
      return itens.map((caixa, i) => ({
        dentro: caixa.left >= area.left - 1 && caixa.right <= area.right + 1,
        livre: itens
          .slice(0, i)
          .every((antes) => caixa.left >= antes.right + 7 || caixa.top >= antes.bottom + 7),
      }));
    });
    for (const item of distancias) expect(item).toEqual({ dentro: true, livre: true });
  }
});
