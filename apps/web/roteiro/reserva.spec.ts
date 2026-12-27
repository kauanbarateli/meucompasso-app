import { expect, test } from "./casca.ts";

test("reserva pela ação da tarefa, devolve foco e mostra o horário no Painel", async ({
  page,
  app,
}) => {
  const titulo = "Preparar proposta sintética";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  const linha = page.getByRole("button", { name: titulo, exact: true });
  await linha.focus();
  await page.keyboard.press("Enter");

  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const reservar = detalhe.getByRole("button", { name: "Reservar tempo" });
  await reservar.focus();
  await page.keyboard.press("Enter");
  const janela = page.getByRole("dialog", { name: "Reservar tempo" });
  await expect(janela).toBeVisible();
  await janela.getByLabel("Horário", { exact: true }).fill("23:59");
  await janela.getByLabel("Duração", { exact: true }).selectOption("45");
  await janela.getByRole("button", { name: "Reservar horário" }).press("Enter");
  await expect(janela).not.toBeVisible();
  await expect(reservar).toBeFocused();
  await expect(detalhe.getByText("Horário reservado.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detalhe).not.toBeVisible();

  await page.locator('nav a[href="/"]').first().click();
  await expect(
    page.getByRole("list", { name: "Dias da semana" }).getByRole("listitem"),
  ).toHaveCount(7);
  const proximos = page.getByRole("list", { name: "Próximos compromissos" });
  await expect(proximos.getByRole("listitem")).toContainText(titulo);
  await expect(proximos.getByRole("listitem")).toContainText("23:59");
  await expect(proximos.getByRole("listitem")).toContainText("Reserva de tempo");
});

test("cancelar e salvar a reserva preservam o rascunho da tarefa sem enviar a edição", async ({
  page,
  app,
  casca,
}) => {
  const titulo = "Tarefa com rascunho";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const campo = detalhe.getByLabel("Título", { exact: true });
  const rascunho = "Título alterado e ainda não salvo";
  await campo.fill(rascunho);
  let edicoes = 0;
  page.on("request", (pedido) => {
    if (
      pedido.url().endsWith("/api/v1/comandos") &&
      pedido.method() === "POST" &&
      pedido.postDataJSON()?.command === "editarTarefa"
    )
      edicoes++;
  });
  const abrir = detalhe.getByRole("button", { name: "Reservar tempo" });
  const reserva = page.getByRole("dialog", { name: "Reservar tempo" });

  await abrir.click();
  await reserva.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(reserva).toBeHidden();
  await expect(campo).toHaveValue(rascunho);

  await abrir.click();
  await reserva.getByLabel("Horário", { exact: true }).fill("14:00");
  await reserva.getByRole("button", { name: "Reservar horário" }).click();
  await expect(reserva).toBeHidden();
  await expect(detalhe).toBeVisible();
  await expect(campo).toHaveValue(rascunho);
  if (casca === "memoria") {
    expect(await page.evaluate(() => window.memoria.enviosPorNome.editarTarefa ?? 0)).toBe(0);
  } else {
    expect(edicoes).toBe(0);
  }
});

test("reabre Reservar tempo antes do close anterior e começa com novos campos", async ({
  page,
  app,
}) => {
  const titulo = "Tarefa da segunda abertura";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const abrir = detalhe.getByRole("button", { name: "Reservar tempo", exact: true });
  await abrir.click();
  const reserva = page.getByRole("dialog", { name: "Reservar tempo" });
  await reserva.getByLabel("Horário", { exact: true }).fill("14:00");
  await reserva.getByLabel("Duração", { exact: true }).selectOption("45");

  await page.evaluate(() => {
    const abrir = [...document.querySelectorAll("button")].find(
      (botao) => botao.textContent?.trim() === "Reservar tempo",
    );
    window.addEventListener("popstate", () => queueMicrotask(() => abrir?.click()), { once: true });
  });
  await reserva.getByRole("button", { name: "Cancelar", exact: true }).click();
  await reserva.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(reserva.getByText(titulo, { exact: true })).toBeVisible();
  await expect(reserva.getByLabel("Horário", { exact: true })).toHaveValue("");
  await expect(reserva.getByLabel("Duração", { exact: true })).toHaveValue("30");
  await reserva.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(reserva).toBeHidden();
  await expect(abrir).toBeFocused();
});

test("remonta a reserva sem resposta e confirma o mesmo pedido", async ({ page, app, casca }) => {
  const titulo = "Tarefa de reserva incerta";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const abrir = detalhe.getByRole("button", { name: "Reservar tempo", exact: true });
  await abrir.click();
  const reserva = page.getByRole("dialog", { name: "Reservar tempo" });
  await reserva.getByLabel("Horário", { exact: true }).fill("14:00");
  await reserva.getByLabel("Duração", { exact: true }).selectOption("45");

  const pedidos: unknown[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().endsWith("/api/v1/comandos") && pedido.method() === "POST") {
      const operacao = pedido.postDataJSON();
      if (operacao?.command === "criarReserva") pedidos.push(operacao);
    }
  });
  await app.perderProximaResposta();
  await reserva.getByRole("button", { name: "Reservar horário" }).click();
  await expect(reserva.getByText(/Ainda não sabemos se o horário foi reservado/)).toBeVisible();
  await reserva.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(reserva).toHaveCount(0);

  await abrir.click();
  await expect(reserva.getByText(/Ainda não sabemos se o horário foi reservado/)).toBeVisible();
  await expect(reserva.getByLabel("Horário", { exact: true })).toHaveValue("14:00");
  await expect(reserva.getByLabel("Duração", { exact: true })).toHaveValue("45");
  await reserva.getByRole("button", { name: "Confirmar novamente" }).click();
  await expect(reserva).toHaveCount(0);
  if (casca === "next") {
    expect(pedidos).toHaveLength(2);
    expect(pedidos[1]).toEqual(pedidos[0]);
    expect(pedidos[0]).toMatchObject({ operation_id: expect.any(String) });
  }
  await page.keyboard.press("Escape");
  await expect(detalhe).toBeHidden();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Tarefa de reserva incerta, 14:00/ })).toHaveCount(
    1,
  );
});

test("depois de recarregar, Reservar tempo mostra o horário que já foi gravado", async ({
  page,
  app,
}) => {
  const titulo = "Tarefa para conferir após recarga";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  const tarefa = page.getByRole("button", { name: titulo, exact: true });
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const abrir = detalhe.getByRole("button", { name: "Reservar tempo", exact: true });
  const reserva = page.getByRole("dialog", { name: "Reservar tempo" });
  await tarefa.click();
  await abrir.click();
  await reserva.getByLabel("Horário", { exact: true }).fill("14:00");
  await app.perderProximaResposta();
  await reserva.getByRole("button", { name: "Reservar horário" }).click();
  await expect(reserva.getByText(/Ainda não sabemos se o horário foi reservado/)).toBeVisible();

  await page.reload();
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  await abrir.click();
  await expect(reserva.getByRole("heading", { name: "Horários já reservados" })).toBeVisible();
  await expect(reserva.getByText(/14:00.*14:30/)).toBeVisible();
  await expect(reserva.getByRole("button", { name: "Reservar horário" })).toHaveCount(0);
  await reserva.getByRole("button", { name: "Reservar outro horário" }).click();
  await expect(reserva.getByRole("button", { name: "Reservar horário" })).toBeVisible();
});

test("a reserva pergunta antes de perder a última alteração por qualquer saída", async ({
  page,
  app,
}) => {
  await app.abrir();
  const titulo = "Reserva com rascunho sintético";
  await app.tarefaDeOntem(titulo);
  await page.locator('nav a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const abrir = detalhe.getByRole("button", { name: "Reservar tempo", exact: true });
  await abrir.click();
  const reserva = page.getByRole("dialog", { name: "Reservar tempo" });
  await reserva.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(reserva).toHaveCount(0);
  await abrir.click();
  const hora = reserva.getByLabel("Horário", { exact: true });
  await hora.fill("14:30");
  for (const saida of ["Escape", "Fechar", "Cancelar", "Voltar"] as const) {
    await hora.focus();
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "Voltar") await page.goBack();
    else await reserva.getByRole("button", { name: saida, exact: true }).click();
    await expect(reserva.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(reserva.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await reserva.getByRole("button", { name: "Continuar editando" }).click();
    await expect(hora).toHaveValue("14:30");
    await expect(hora).toBeFocused();
  }
  await reserva.getByRole("button", { name: "Cancelar", exact: true }).click();
  await reserva.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(reserva).toHaveCount(0);
  await expect(abrir).toBeFocused();
});
