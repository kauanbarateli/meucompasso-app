import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

test("lista atrasadas e devolve o foco ao fechar o detalhe pelo teclado", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Revisar documento sintético");
  await page.reload();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const linha = page.getByRole("button", { name: "Revisar documento sintético", exact: true });
  await expect(page.getByText("Atrasadas", { exact: false })).toBeVisible();
  await expect(page.getByText(/^Atrasada ·/)).toBeVisible();
  await linha.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Detalhes da tarefa" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(linha).toBeFocused();
});

test("o filtro de situação fica no endereço", async ({ page, app }) => {
  await app.abrir();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByLabel("Situação").selectOption("cancelled");
  await expect(page).toHaveURL(/situacao=cancelled/);
});

test("o filtro escolhido antes de hidratar é aplicado", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A retenção de scripts é da casca Next.");
  await app.abrir();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const consultas: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().includes("/api/v1/consultas/listaDeTarefas")) consultas.push(pedido.url());
  });
  const liberar = Promise.withResolvers<void>();
  let retidos = 0;
  await page.route("**/_next/static/chunks/**", async (rota) => {
    if (rota.request().resourceType() === "script") {
      retidos++;
      await liberar.promise;
    }
    await rota.continue();
  });
  try {
    await page.reload({ waitUntil: "commit" });
    await expect.poll(() => retidos).toBeGreaterThan(0);
    const filtro = page.getByLabel("Situação");
    await expect(filtro).toBeEnabled();
    await filtro.selectOption("cancelled");
    await expect(filtro).toHaveValue("cancelled");
  } finally {
    liberar.resolve();
  }
  await expect(page.getByLabel("Situação")).toHaveValue("cancelled");
  await expect(page).toHaveURL(/situacao=cancelled/);
  await expect
    .poll(() => consultas.some((url) => new URL(url).searchParams.get("status") === "cancelled"))
    .toBe(true);
});

test("o filtro conserva a escolha feita antes da página ficar viva", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova segura os scripts servidos com o HTML do Next.");
  await app.abrir();
  let liberar = () => {};
  const aguardar = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  await page.route("**/_next/static/**/*.js", async (rota) => {
    await aguardar;
    await rota.continue().catch(() => {});
  });
  const filtro = page.getByLabel("Situação", { exact: true });
  try {
    await page.goto(ENDERECOS.tarefas, { waitUntil: "commit" });
    await expect(filtro).toBeVisible();
    await expect(filtro).toBeEnabled();
    await filtro.selectOption("cancelled");
  } finally {
    liberar();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(page).toHaveURL(/situacao=cancelled/);
  await page.reload();
  await expect(filtro).toHaveValue("cancelled");
});

test("a tarefa criada pela lista aparece sem recarregar a página", async ({ page, app }) => {
  await app.abrir();
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  for (const [escolha, titulo] of [
    ["hoje", "Nova tarefa sintética"],
    ["amanha", "Tarefa de amanhã"],
  ] as const) {
    await page.getByRole("button", { name: "Adicionar tarefa" }).click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    await janela.getByLabel("O que você precisa fazer?").fill(titulo);
    await janela.getByLabel("Prazo").selectOption(escolha);
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await page.getByRole("button", { name: "Voltar às tarefas" }).click();
    await expect(page.getByRole("button", { name: titulo, exact: true })).toBeVisible();
  }

  await app.enviando(() =>
    page.getByRole("checkbox", { name: "Concluir Nova tarefa sintética" }).click(),
  );
  await expect(page.getByText("1 de 1 concluídas", { exact: true })).toBeVisible();
  const menu = page.locator(`a[href="${ENDERECOS.tarefas}"]`).first();
  await expect(menu.getByRole("status")).toHaveCount(0);
  await page.locator(`nav a[href="${ENDERECOS.painel}"]`).first().click();
  await expect(page.getByRole("progressbar", { name: "1 de 1 concluídas" })).toBeVisible();
});

test("Lista e Painel contam a mesma leitura com e sem atrasada", async ({ page, app }) => {
  await app.abrir();
  const painel = page.locator(`nav a[href="${ENDERECOS.painel}"]`).first();
  const lista = page.locator(`a[href="${ENDERECOS.tarefas}"]`).first();
  await lista.click();
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Tarefa do dia");
  await janela.getByLabel("Prazo").selectOption("hoje");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  const conferir = (name: string) => expect(page.getByRole("progressbar", { name })).toBeVisible();
  await conferir("0 de 1 concluídas");
  await painel.click();
  await conferir("0 de 1 concluídas");
  await app.tarefaDeOntem("Tarefa atrasada");
  await page.reload();
  await conferir("0 de 2 concluídas");
  await lista.click();
  await conferir("0 de 2 concluídas");
  await app.enviando(() =>
    page.getByRole("checkbox", { name: "Concluir Tarefa atrasada" }).click(),
  );
  await conferir("1 de 2 concluídas");
  await painel.click();
  await conferir("1 de 2 concluídas");
});

test("confirma o envio sem recibo mesmo depois de reler outra versão", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  const titulo = "Tarefa que ficou sem recibo";
  await app.tarefaDeOntem(titulo);
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const soltar = await app.segurarEnvio();
  const primeiro = casca === "next" ? page.waitForRequest("**/api/v1/comandos") : null;
  await page.getByRole("checkbox", { name: `Concluir ${titulo}` }).click();
  await soltar("sem_resposta");
  const alerta = page.getByRole("alert").filter({ hasText: titulo });
  await expect(alerta).toBeVisible();
  const filtro = page.getByLabel("Situação", { exact: true });
  await filtro.selectOption("done");
  const reabrir = page.getByRole("checkbox", { name: `Reabrir ${titulo}` });
  await expect(reabrir).toBeChecked();
  const repetido = casca === "next" ? page.waitForRequest("**/api/v1/comandos") : null;
  // O botão fica ao lado da frase anunciada, no mesmo aviso, e não dentro dela.
  const aviso = page.locator(".tarefas-aviso").filter({ has: alerta });
  await expect(alerta.getByRole("button")).toHaveCount(0);
  await aviso.getByRole("button", { name: "Confirmar alteração anterior" }).click();
  if (primeiro && repetido)
    expect((await repetido).postDataJSON()).toEqual((await primeiro).postDataJSON());
  await expect(alerta).toBeHidden();
  await app.enviando(() => reabrir.click());
  await expect(page.getByRole("button", { name: titulo, exact: true })).toHaveCount(0);
});

test("Lista e Painel viram o dia juntos sem rede", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A casca em memória usa o relógio controlado pelo roteiro.");
  await page.clock.install({ time: new Date("2026-12-27T02:57:00Z") });
  await app.abrir();
  for (const titulo of ["Vence hoje", "Feita hoje"]) {
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    await janela.getByLabel("O que você precisa fazer?").fill(titulo);
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await page.getByRole("button", { name: "Voltar ao painel" }).click();
  }
  // "Seu dia" lista as mesmas tarefas: a marca é a do bloco delas.
  const bloco = page.locator(".tarefas-de-hoje");
  await bloco.getByRole("checkbox", { name: /Feita hoje/ }).click();
  await expect(page.getByRole("progressbar", { name: "1 de 2 concluídas" })).toBeVisible();
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
  await expect(page.getByRole("progressbar", { name: "1 de 2 concluídas" })).toBeVisible();
  // A virada sem rede precisa da lista que já foi lida, além da contagem que veio do Painel.
  await expect(page.getByRole("button", { name: "Vence hoje", exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.memoria.derrubarConsultas = true;
  });
  await page.clock.runFor(6 * 60_000);
  await expect(page.getByRole("progressbar", { name: "0 de 1 concluídas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Atrasadas 1 tarefa" })).toBeVisible();
  await page.locator(`nav a[href="${ENDERECOS.painel}"]`).first().click();
  await expect(page.getByRole("progressbar", { name: "0 de 1 concluídas" })).toBeVisible();
});

test("falha na primeira leitura do dia não mostra lista vazia", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A casca em memória permite invalidar só a leitura do dia.");
  await app.abrir();
  await app.tarefaDeOntem("Uma tarefa existente");
  await page.goto(`${ENDERECOS.tarefas}?tarefasInvalidas=vazia`);
  await expect(page.getByText("Não foi possível carregar as tarefas.")).toBeVisible();
  await expect(page.getByText("Nenhuma tarefa nesta lista.")).toHaveCount(0);
  await page.evaluate(() => {
    window.memoria.tarefasInvalidas = null;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(
    page.getByRole("button", { name: "Uma tarefa existente", exact: true }),
  ).toBeVisible();
});

test("a Lista relê ao recuperar o foco", async ({ page, app, casca }) => {
  await app.abrir();
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
  await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
  await app.tarefaDeOntem("Tarefa gravada fora da lista");
  const consulta =
    casca === "next" ? page.waitForRequest("**/api/v1/consultas/listaDeTarefas**") : null;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await consulta;
  await expect(
    page.getByRole("button", { name: "Tarefa gravada fora da lista", exact: true }),
  ).toBeVisible();
});

test("dois cliques em concluir enquanto envia gravam uma vez sem alerta", async ({ page, app }) => {
  await app.abrir();
  const titulo = "Tarefa com dois cliques";
  await app.tarefaDeOntem(titulo);
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
  const soltar = await app.segurarEnvio();
  await page.getByRole("checkbox", { name: `Concluir ${titulo}` }).dblclick();
  await soltar();
  await expect(page.getByRole("checkbox", { name: `Reabrir ${titulo}` })).toBeChecked();
  await expect(page.getByText("Aguarde a alteração em andamento.")).toHaveCount(0);
});
