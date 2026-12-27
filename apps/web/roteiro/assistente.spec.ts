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
