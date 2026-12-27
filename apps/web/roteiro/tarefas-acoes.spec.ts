import { ENDERECOS } from "../telas/enderecos.ts";
import { conferirPixelsDaCaptura } from "./capturas.ts";
import { expect, test } from "./casca.ts";

for (const modo of ["lista", "painel"]) {
  test(`mostra as ações registradas ao abrir pelo ${modo}`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "O registro sintético roda na casca em memória.");
    const titulo = "Rever o rascunho certo";
    await app.abrir();
    await app.tarefaDeOntem("Outro rascunho");
    await app.tarefaDeOntem(titulo);
    await page.goto(
      `${modo === "painel" ? ENDERECOS.painel : ENDERECOS.tarefas}?acoesDeTarefas=${modo}`,
    );
    await page.getByRole("button", { name: titulo, exact: true }).click();

    const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
    const primeira = detalhe.getByRole("button", { name: `Primeira ação: ${titulo}` });
    const segunda = detalhe.getByRole("button", { name: "Segunda ação" });
    await expect(primeira).toBeVisible();
    const id = new URL(page.url()).searchParams.get("tarefa");
    expect(id).toBeTruthy();
    await expect(primeira).toHaveAttribute("data-tarefa-recebida", id ?? "");
    await expect(segunda).toBeVisible();
    const botoes = await detalhe.getByRole("button").allTextContents();
    expect(botoes.indexOf("Excluir tarefa")).toBeGreaterThanOrEqual(0);
    expect(botoes.indexOf("Excluir tarefa")).toBeLessThan(
      botoes.indexOf(`Primeira ação: ${titulo}`),
    );
    expect(botoes.indexOf(`Primeira ação: ${titulo}`)).toBeLessThan(botoes.indexOf("Segunda ação"));
  });
}

test("preserva as medidas da folha com ações ausentes, vazias e uma ação", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O registro sintético roda na casca em memória.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  const tituloDaTarefa = "Uma tarefa para medir as ações";
  await app.tarefaDeOntem(tituloDaTarefa);
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });

  async function medir(modo: "ausentes" | "vazia" | "uma") {
    await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=${modo}`);
    await page.getByRole("button", { name: tituloDaTarefa, exact: true }).click();
    await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(tituloDaTarefa);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const geometria = await detalhe.evaluate((folha) =>
      Object.fromEntries(
        (
          [
            ["título da folha", "h2"],
            ["título da tarefa", "textarea[id$=-titulo]"],
            ["descrição", "textarea[id$=-descricao]"],
            ["dia", "input[type=date]"],
            ["hora", "input[type=time]"],
            ["rodapé", "footer"],
          ] as const
        ).map(([nome, seletor]) => {
          const elemento = folha.querySelector(seletor);
          if (!elemento) throw new Error(`Falta medir: ${nome}`);
          const { x, y, width, height } = elemento.getBoundingClientRect();
          return [nome, { x, y, width, height }];
        }),
      ),
    );
    const botoes = await detalhe
      .getByRole("button")
      .evaluateAll((elementos) =>
        elementos.map(
          (elemento) => elemento.getAttribute("aria-label") ?? elemento.textContent?.trim(),
        ),
      );
    const elementosComCaixa = await detalhe.evaluate(
      (folha) =>
        [...folha.querySelectorAll("*")].filter((elemento) => elemento.getClientRects().length > 0)
          .length,
    );
    const captura =
      modo === "uma" ? null : await detalhe.screenshot({ animations: "disabled", caret: "hide" });
    return { medidas: { geometria, botoes, elementosComCaixa }, captura };
  }

  const { medidas: ausentes, captura: capturaAusente } = await medir("ausentes");
  const { medidas: vazia, captura: capturaVazia } = await medir("vazia");
  expect(vazia).toEqual(ausentes);
  if (!capturaVazia || !capturaAusente)
    throw new Error("Faltam as capturas de ações vazias e ausentes.");
  await conferirPixelsDaCaptura(
    page,
    capturaVazia,
    capturaAusente,
    "Detalhes sem ações extras",
    1,
    true,
  );
  const { medidas: comAcao } = await medir("uma");
  const nomeDaAcao = `Primeira ação: ${tituloDaTarefa}`;
  expect(comAcao.geometria).toEqual(ausentes.geometria);
  expect(comAcao.botoes.filter((nome) => nome === nomeDaAcao)).toHaveLength(1);
  expect(comAcao.botoes.filter((nome) => nome !== nomeDaAcao)).toEqual(ausentes.botoes);
  expect(comAcao.elementosComCaixa).toBe(ausentes.elementosComCaixa + 1);
});

test("a comparação ignora um nível e limita as diferenças maiores a oito pixels", async ({
  page,
}) => {
  const imagens = await page.evaluate(() => {
    function gerar(variacoes: number[]) {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 1;
      const contexto = canvas.getContext("2d");
      if (!contexto) throw new Error("Canvas indisponível.");
      const pixels = contexto.createImageData(32, 1);
      for (let i = 0; i < 32; i++) {
        pixels.data[i * 4] = 100 + (variacoes[i] ?? 0);
        pixels.data[i * 4 + 1] = 100;
        pixels.data[i * 4 + 2] = 100;
        pixels.data[i * 4 + 3] = 255;
      }
      contexto.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1] ?? "";
    }
    return {
      base: gerar([]),
      tolerada: gerar([...Array(14).fill(1), ...Array(8).fill(2)]),
      excessiva: gerar([...Array(14).fill(1), ...Array(9).fill(2)]),
    };
  });
  const base = Buffer.from(imagens.base, "base64");
  await conferirPixelsDaCaptura(
    page,
    Buffer.from(imagens.tolerada, "base64"),
    base,
    "Até oito",
    1,
    true,
  );
  await expect(
    conferirPixelsDaCaptura(page, Buffer.from(imagens.excessiva, "base64"), base, "Nove", 1, true),
  ).rejects.toThrow();
});

const SAIDAS = ["cancelar", "enviar", "Esc", "Voltar"];

for (const saida of SAIDAS) {
  test(`janela de dentro: ${saida} preserva a folha e seu rascunho`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "memoria", "A ação sintética roda na casca em memória.");
    await app.abrir();
    await app.tarefaDeOntem("Título antes da ação");
    await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=janela`);
    const entradas = () => page.evaluate(() => history.length);
    const noInicio = await entradas();
    await page.getByRole("button", { name: "Título antes da ação", exact: true }).click();
    const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    const descricao = detalhe.getByLabel("Descrição");
    await descricao.fill("Rascunho da tarefa");
    expect(await entradas()).toBe(noInicio + 1);

    const abrir = detalhe.getByRole("button", { name: "Abrir ação" });
    await abrir.click();
    const interna = page.getByRole("dialog", { name: "Janela da ação" });
    await interna.getByLabel("Texto da ação").fill("Texto só da ação");
    expect(await entradas()).toBe(noInicio + 2);

    if (saida === "cancelar") await interna.getByRole("button", { name: "Cancelar ação" }).click();
    else if (saida === "enviar") await interna.getByRole("button", { name: "Enviar ação" }).click();
    else if (saida === "Esc") await page.keyboard.press("Escape");
    else await page.evaluate(() => history.back());

    await expect(interna).toHaveCount(0);
    await expect(detalhe).toBeVisible();
    await expect(abrir).toBeFocused();
    await expect(descricao).toHaveValue("Rascunho da tarefa");
    expect(await page.evaluate(() => window.memoria.enviosPorNome.editarTarefa ?? 0)).toBe(0);

    await page.evaluate(() => history.back());
    await expect(detalhe.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await detalhe.getByRole("button", { name: "Continuar editando" }).click();
    await expect(descricao).toHaveValue("Rascunho da tarefa");
    expect(await page.evaluate(() => window.memoria.enviosPorNome.editarTarefa ?? 0)).toBe(0);
  });
}

test("o título abre perto do topo físico da folha da tarefa", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "A medida roda nas duas versões da casca sintética.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa para medir");
  await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=janela`);
  await page.getByRole("button", { name: "Tarefa para medir", exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const titulo = detalhe.getByRole("heading", { name: "Detalhes da tarefa" });
  await expect(titulo).toBeVisible();
  const distancia = await titulo.evaluate((elemento) => {
    const borda = elemento.closest("dialog")?.getBoundingClientRect().top;
    return borda === undefined
      ? Number.POSITIVE_INFINITY
      : elemento.getBoundingClientRect().top - borda;
  });
  expect(distancia).toBeGreaterThanOrEqual(0);
  expect(distancia).toBeLessThanOrEqual(40);
});

for (const saida of [
  "Esc com foco no corpo",
  "Voltar após perder a resposta",
  "salto durante o envio",
]) {
  test(`janela interna: ${saida} conserva uma saída e o rascunho`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "O envio da ação é sintético.");
    await app.abrir();
    await app.tarefaDeOntem("Tarefa com ação pendente");
    await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=janela`);
    await page.getByRole("button", { name: "Tarefa com ação pendente", exact: true }).click();
    const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    const descricao = detalhe.getByLabel("Descrição");
    await descricao.fill("Rascunho que fica na tarefa");
    await detalhe.getByRole("button", { name: "Abrir ação" }).click();
    const interna = page.getByRole("dialog", { name: "Janela da ação" });
    const texto = interna.getByLabel("Texto da ação");
    const descarte = detalhe.getByRole("heading", { name: "Descartar alterações?" });
    await texto.fill("Resposta pendente");
    if (saida !== "Esc com foco no corpo") {
      await interna.getByRole("button", { name: "Enviar ação" }).click();
      await expect(texto).toBeDisabled();
    }

    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("BODY");

    if (saida === "salto durante o envio") {
      await page.evaluate(() => history.go(-2));
      await expect(interna).toBeVisible();
      await expect(texto).toBeDisabled();
      await expect(descarte).toHaveCount(0);
      await page.evaluate(() => window.dispatchEvent(new Event("acao-de-prova-sem-resposta")));
      await expect(interna.getByRole("alert")).toBeVisible();
      await page.evaluate(() => history.back());
      await expect(interna).toHaveCount(0);
      await page.evaluate(() => history.back());
      await expect(descarte).toBeVisible();
    } else {
      if (saida === "Voltar após perder a resposta") {
        await page.keyboard.press("Escape");
        await expect(interna).toBeVisible();
        await expect(descarte).toHaveCount(0);
        await page.evaluate(() => window.dispatchEvent(new Event("acao-de-prova-sem-resposta")));
        await expect(interna.getByRole("alert")).toHaveText("Sem resposta da ação.");
        await page.evaluate(() => history.back());
      } else {
        await page.keyboard.press("Escape");
      }
      await expect(interna).toHaveCount(0);
      await expect(descarte).toHaveCount(0);
      await expect(descricao).toHaveValue("Rascunho que fica na tarefa");
      await page.evaluate(() => history.back());
      await expect(descarte).toBeVisible();
    }
    await detalhe.getByRole("button", { name: "Continuar editando" }).click();
    await expect(descricao).toHaveValue("Rascunho que fica na tarefa");
    expect(await page.evaluate(() => window.memoria.enviosPorNome.editarTarefa ?? 0)).toBe(0);
  });
}

test("janela interna enviando segura salto com a folha sem rascunho", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O envio da ação é sintético.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sem rascunho");
  await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=janela`);
  await page.getByRole("button", { name: "Tarefa sem rascunho", exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await detalhe.getByRole("button", { name: "Abrir ação" }).click();
  const interna = page.getByRole("dialog", { name: "Janela da ação" });
  const texto = interna.getByLabel("Texto da ação");
  await texto.fill("Resposta pendente");
  await interna.getByRole("button", { name: "Enviar ação" }).click();
  await expect(texto).toBeDisabled();

  await page.evaluate(() => history.go(-2));
  await expect(interna).toBeVisible();
  await expect(texto).toHaveValue("Resposta pendente");
  await page.evaluate(() => window.dispatchEvent(new Event("acao-de-prova-sem-resposta")));
  await expect(interna.getByRole("alert")).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(interna).toHaveCount(0);
  await expect(detalhe).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(detalhe).toHaveCount(0);
});

for (const comando of ["Salvar", "Confirmar exclusão", "Confirmar alteração anterior"]) {
  test(`a ação espera enquanto a folha envia por ${comando}`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "O envio da ação é sintético.");
    await app.abrir();
    await app.tarefaDeOntem("Tarefa com gravação");
    await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=janela`);
    await page.getByRole("button", { name: "Tarefa com gravação", exact: true }).click();
    const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    if (comando === "Salvar") await detalhe.getByLabel("Descrição").fill("Texto para salvar");
    else await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();

    if (comando === "Confirmar alteração anterior") {
      await app.perderProximaResposta();
      await detalhe.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
    }

    const soltar = await app.segurarEnvio();
    try {
      await detalhe.getByRole("button", { name: comando, exact: true }).click();
      // Salvar também faz uma leitura. A porta de prova só segura o envio que vem depois.
      await expect.poll(() => page.evaluate(() => window.memoria.segurar)).toBe(false);
      await expect(detalhe.getByRole("status")).toHaveText(
        "Aguarde a confirmação da alteração da tarefa.",
      );
      const abrir = detalhe.locator("button").filter({ hasText: "Abrir ação" });
      await expect(abrir.locator("xpath=ancestor::*[@inert]")).toHaveCount(1);
      await abrir.evaluate((botao) =>
        botao.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
      );
      await expect(page.getByRole("dialog", { name: "Janela da ação" })).toHaveCount(0);
    } finally {
      await soltar();
    }
    await expect(detalhe).toHaveCount(0);
    if (comando === "Salvar") {
      await page.getByRole("button", { name: "Tarefa com gravação", exact: true }).click();
      await expect(detalhe.getByLabel("Descrição")).toHaveValue("Texto para salvar");
    }
  });
}

test("remontar a janela interna reaproveita a entrada do histórico", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A remontagem é provocada pela ação sintética.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa para remontar");
  await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=remontagem`);
  await page.getByRole("button", { name: "Tarefa para remontar", exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const interna = page.getByRole("dialog", { name: "Janela da ação" });
  await detalhe.getByRole("button", { name: "Abrir ação" }).click();
  const entradas = await page.evaluate(() => history.length);
  await interna.getByRole("button", { name: "Remontar janela" }).click();
  await expect(interna).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(entradas);

  await page.evaluate(() => history.back());
  await expect(interna).toHaveCount(0);
  await expect(detalhe).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(detalhe).toHaveCount(0);
});

test("remontagem depois da regravação conserva a janela e as duas voltas", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A remontagem é provocada pela ação sintética.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa para remontar após regravação");
  await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=remontagem`);
  await page
    .getByRole("button", { name: "Tarefa para remontar após regravação", exact: true })
    .click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  const interna = page.getByRole("dialog", { name: "Janela da ação" });
  await detalhe.getByRole("button", { name: "Abrir ação" }).click();
  await expect(interna).toBeVisible();
  const { entradas, marca } = await page.evaluate(() => ({
    entradas: history.length,
    marca: history.state?.__appJanela,
  }));
  expect(marca).toBeTruthy();
  // Reproduz o estado de uma regravação pelo roteador que não preserva a marca externa.
  await page.evaluate(() => {
    const estado = { ...history.state };
    delete estado.__appJanela;
    // Uma referência antiga do roteador pode escapar do protetor de replaceState.
    History.prototype.replaceState.call(history, estado, "", location.href);
  });
  await interna.getByRole("button", { name: "Remontar janela" }).click();
  await expect(interna).toBeVisible();
  expect(await page.evaluate(() => history.state?.__appJanela)).toBe(marca);
  expect(await page.evaluate(() => history.length)).toBe(entradas);
  await page.goBack();
  await expect(interna).toHaveCount(0);
  await expect(detalhe).toBeVisible();
  await page.goBack();
  await expect(detalhe).toHaveCount(0);
});
