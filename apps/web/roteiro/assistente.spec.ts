import { expect, test } from "./casca.ts";

test.beforeEach(({ casca }) => {
  test.skip(casca !== "next", "A resposta pronta é consultada no serviço.");
});

test("pergunta pelo dia e devolve o foco ao fechar", async ({ page, app }) => {
  await app.abrir();
  const botao = page.getByRole("button", { name: "Perguntar ao Timbro" });
  await botao.click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  await expect(janela).toBeVisible();
  await janela.getByRole("button", { name: "O que falta fazer hoje?" }).click();
  await expect(janela.getByText("Você não tem tarefas em aberto hoje.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();
  await expect(botao).toBeFocused();
});

test("o botão não cobre a captura em telas estreitas", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Tarefas", exact: true }).first().click();
  for (const largura of [320, 768]) {
    await page.setViewportSize({ width: largura, height: 800 });
    const assistente = page.getByRole("button", { name: "Perguntar ao Timbro" });
    const captura = page.getByRole("button", { name: /Capturar/ }).last();
    await expect(assistente).toBeVisible();
    await expect(captura).toBeVisible();
    const a = await assistente.boundingBox();
    const b = await captura.boundingBox();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    if (!a || !b) throw new Error("Botão sem caixa.");
    expect(
      a.y + a.height <= b.y ||
        b.y + b.height <= a.y ||
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x,
    ).toBe(true);
  }
});

test("em 320 o campo e a ação ficam um embaixo do outro, e nada é cortado", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await app.abrir();
  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  const limite = await janela.boundingBox();
  if (!limite) throw new Error("Janela sem caixa.");
  const acoes = [
    "Revisar os custos da campanha",
    "Ver meus próximos avisos",
    "Registrar a leitura de hoje",
    "O que falta fazer hoje?",
    "Perguntar",
  ];
  for (const nome of acoes) {
    const caixa = await janela.getByRole("button", { name: nome, exact: true }).boundingBox();
    expect(caixa, nome).not.toBeNull();
    expect((caixa?.x ?? 0) + (caixa?.width ?? 0), nome).toBeLessThanOrEqual(
      limite.x + limite.width,
    );
  }
  const campo = await janela.getByLabel("Sua pergunta").boundingBox();
  const perguntar = await janela
    .getByRole("button", { name: "Perguntar", exact: true })
    .boundingBox();
  expect(perguntar?.y ?? 0).toBeGreaterThanOrEqual((campo?.y ?? 0) + (campo?.height ?? 0));
});

test("destaca a primeira tarefa com projeto e hora, e abre essa tarefa", async ({ page, app }) => {
  await app.abrir();
  const cabecalhos = app.cabecalhos();
  async function ler(consulta: string) {
    const resposta = await page.request.get(`/api/v1/consultas/${consulta}`, {
      headers: cabecalhos,
    });
    return (await resposta.json()).data;
  }
  async function aplicar(
    command: string,
    entity_id: string,
    changes: Record<string, unknown>,
    observed_version: number | null = null,
  ) {
    const resposta = await page.request.post("/api/v1/comandos", {
      headers: { ...cabecalhos, origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        command,
        operation_id: crypto.randomUUID(),
        entity_id,
        observed_version,
        after: null,
        changes,
        created_at: new Date().toISOString(),
      },
    });
    expect((await resposta.json()).receipt.result, command).toBe("applied");
  }
  const { hoje } = await ler("tarefasDeHoje");
  const projeto = crypto.randomUUID();
  await aplicar("criarProjeto", projeto, { name: { next: "Aurora" } });
  const primeira = crypto.randomUUID();
  const criar = (id: string, title: string, due_time?: string) =>
    aplicar("criarTarefa", id, {
      title: { next: title },
      description: { next: "" },
      due_on: { next: hoje },
      ...(due_time && { due_time: { next: due_time } }),
    });
  await criar(primeira, "Revisar os custos da campanha", "11:00");
  await criar(crypto.randomUUID(), "Enviar a proposta");
  const vinculo = await ler(`projetoDaTarefa?id=${primeira}`);
  await aplicar(
    "vincularTarefa",
    primeira,
    { project: { seen: null, next: projeto } },
    vinculo.version,
  );
  await page.reload();
  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  await janela.getByRole("button", { name: "O que falta fazer hoje?" }).click();

  await expect(janela.getByText("Você tem 2 tarefas em aberto.")).toBeVisible();
  await expect(janela.getByText("Aurora, com prazo às 11h.")).toBeVisible();
  // As demais vêm depois, sem repetir a que está em destaque.
  await expect(
    janela.getByRole("list", { name: "Tarefas consultadas" }).getByRole("link"),
  ).toHaveText(["Enviar a proposta"]);
  // A pergunta fica do lado direito (26-2564).
  const limite = await janela.boundingBox();
  const balao = await janela.getByText("O que falta fazer hoje?").boundingBox();
  expect((balao?.x ?? 0) + (balao?.width ?? 0)).toBeGreaterThanOrEqual(
    (limite?.x ?? 0) + (limite?.width ?? 0) - 32,
  );

  await janela.getByRole("link", { name: "Revisar os custos da campanha" }).click();
  await expect(janela).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`tarefa=${primeira}`));
});
