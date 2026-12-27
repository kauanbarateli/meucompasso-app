import { expect, fixarHoraDasConsultas, ouvirAvisosDeSaida, test } from "./casca.ts";

test("cria curso, matérias e aulas e mostra a base por aulas", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Meta semanal" })).toBeVisible();
  await expect(
    page.getByText("Crie um plano em uma matéria para acompanhar a meta semanal."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aulas e revisões" })).toBeVisible();
  await expect(page.getByText("Nenhuma aula ou revisão planejada.")).toBeVisible();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Tipografia sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Tipografia sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("0 de 2 aulas").first()).toBeVisible();
  const proximas = page.getByRole("region", { name: "Aulas e revisões" });
  await expect(proximas.getByText("Aula 1", { exact: true })).toBeVisible();
  await expect(proximas.getByText("Aula 2", { exact: true })).toBeVisible();
  await proximas.getByRole("button", { name: "Concluir Aula 1" }).focus();
  await page.keyboard.press("Enter");
  await expect(proximas.getByText("Aula 1", { exact: true })).toHaveCount(0);
  await expect(proximas.getByText("Aula 2", { exact: true })).toBeVisible();
  await expect(page.getByText("1 de 2 aulas").first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(proximas).toBeVisible();
    const caixa = await proximas.boundingBox();
    if (!caixa) throw new Error("Bloco sem caixa visível.");
    expect(caixa.x).toBeGreaterThanOrEqual(0);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(320);
  }
  await expect(page.getByText("50%").first()).toBeVisible();
});

test("propõe curso e caderno depois de criar um projeto de estudos", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa os vínculos do projeto no serviço.");
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const projeto = page.getByRole("dialog", { name: "Novo projeto" });
  await projeto.getByLabel("Nome do projeto").fill("Projeto sintético de estudos");
  await projeto.getByLabel("É de estudos").check();
  await projeto.getByRole("button", { name: "Salvar" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await expect(proposta.getByLabel("Nome do curso")).toHaveValue("Projeto sintético de estudos");
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
});

test("cria o plano até a prova, mostra a prévia e fixa uma sessão", async ({
  page,
  app,
  casca,
}) => {
  test.setTimeout(120000);
  const t0 = Date.now(); let antes = t0; const lentos: string[] = [];
  const marca = (n: number) => { const agora = Date.now(); if (agora - antes > 1200) lentos.push(`${n}:${agora - antes}`); antes = agora; };
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  marca(71);
  await app.abrir();
  marca(72);
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  marca(73);
  await page.getByRole("button", { name: "Novo curso" }).click();
  marca(74);
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  marca(75);
  await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
  marca(76);
  await proposta.getByLabel("Criar caderno").uncheck();
  marca(77);
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  marca(78);
  await page.getByRole("button", { name: "Nova matéria" }).click();
  marca(79);
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  marca(80);
  await materia.getByLabel("Nome da matéria").fill("Cor sintética");
  marca(81);
  await materia.getByRole("button", { name: "Salvar" }).click();
  marca(82);
  await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
  marca(83);
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  marca(84);
  await aulas.getByLabel("Quantidade").fill("2");
  marca(85);
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  marca(86);
  const criarPlano = page.getByRole("button", { name: "Criar plano" });
  marca(87);
  await criarPlano.click();
  marca(88);
  const janela = page.getByRole("dialog", { name: "Criar plano" });
  marca(89);
  await janela.getByRole("button", { name: "Fechar" }).click();
  marca(90);
  await expect(criarPlano).toBeFocused();
  marca(91);
  await criarPlano.click();
  marca(92);
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  marca(93);
  await janela.getByLabel("Data da prova").fill(prova);
  marca(94);
  await janela.getByLabel("Minutos por dia").fill("60");
  marca(95);
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  marca(96);
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  marca(97);
  await previa.getByRole("button", { name: "Fechar" }).click();
  marca(98);
  await expect(janela.getByRole("button", { name: "Ver prévia" })).toBeFocused();
  marca(99);
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  marca(100);
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  marca(101);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  marca(102);
  const meta = page.getByRole("region", { name: "Meta semanal" });
  marca(103);
  await expect(meta.getByText(/\d+ de \d+ dias/)).toBeVisible();
  marca(104);
  await expect(meta.getByText(/\d+ de \d+ minutos estudados/)).toBeVisible();
  marca(105);
  const proximas = page.getByRole("region", { name: "Aulas e revisões" });
  marca(106);
  await expect(proximas.getByRole("button", { name: /Aula 1/ }).first()).toBeVisible();
  marca(107);
  await proximas
    .getByRole("button", { name: /Aula 1/ })
    .first()
    .click();
  const janelaDaProxima = page.locator("dialog.estudos-janela-sessao");
  marca(112);
  await expect(janelaDaProxima).toBeVisible();
  marca(113);
  await page.keyboard.press("Escape");
  marca(114);
  await expect(janelaDaProxima).toBeHidden();
  marca(115);
  const verPlano = page.getByRole("button", { name: "Ver plano" });
  marca(116);
  await verPlano.click();
  marca(117);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  marca(118);
  await plano.getByRole("button", { name: "Fechar", exact: true }).click();
  marca(119);
  await expect(verPlano).toBeFocused();
  marca(120);
  await verPlano.click();
  marca(121);
  await plano.getByRole("button", { name: "Remover plano" }).click();
  marca(122);
  await page
    .getByRole("dialog", { name: "Remover plano" })
    .getByRole("button", { name: "Fechar" })
    .click();
  await expect(plano.getByRole("button", { name: "Remover plano" })).toBeFocused();
  marca(127);
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  marca(135);
  const linha = plano.locator("li[data-dia]").first();
  marca(136);
  const dia = await linha.getAttribute("data-dia");
  marca(137);
  if (!dia) throw new Error("Sessão sem dia.");
  marca(138);
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  marca(139);
  await linha.getByLabel("Observação").fill("Rascunho no plano");
  marca(140);
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  marca(141);
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
  marca(142);
  await plano.getByRole("button", { name: "Remover plano" }).click();
  marca(143);
  await expect(plano.getByRole("alert")).toContainText("Descartar as alterações?");
  marca(144);
  await plano.getByRole("button", { name: "Continuar editando" }).click();
  marca(145);
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
  marca(146);
  for (const sair of [
    () => linha.getByRole("button", { name: "Cancelar", exact: true }).click(),
    async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    },
    () => page.evaluate(() => history.back()),
    () => plano.getByRole("button", { name: "Fechar", exact: true }).click(),
  ]) {
    await sair();
    await expect(plano.getByRole("alert")).toContainText("Descartar as alterações?");
    await plano.getByRole("button", { name: "Continuar editando" }).click();
    await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
  }
  await linha.getByLabel("Observação").fill("");
  marca(161);
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  marca(162);
  await linha.getByLabel("Minutos").fill("241");
  marca(163);
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  marca(164);
  await expect(linha.getByRole("alert")).toContainText("Mais de quatro horas");
  marca(165);
  await linha.getByLabel("Minutos").fill("30");
  marca(166);
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  marca(167);
  const semana = linha.locator("xpath=../..");
  marca(168);
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  marca(169);
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  marca(170);
  await linha.getByLabel("Observação").fill("Correção em andamento");
  marca(171);
  await expect(linha.getByRole("button", { name: "Desfazer registro" })).toBeDisabled();
  marca(172);
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  marca(173);
  await expect(linha.getByLabel("Observação")).toHaveValue("Correção em andamento");
  marca(174);
  await linha.getByRole("button", { name: "Cancelar", exact: true }).click();
  marca(175);
  await expect(linha.getByRole("alert")).toContainText("Descartar as alterações?");
  marca(176);
  await linha.getByRole("button", { name: "Continuar editando" }).click();
  marca(177);
  await expect(linha.getByLabel("Observação")).toHaveValue("Correção em andamento");
  marca(178);
  await linha.getByLabel("Observação").fill("");
  marca(179);
  await linha.getByLabel("Minutos").fill("15");
  marca(180);
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  marca(181);
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  marca(182);
  await linha.getByRole("button", { name: "Desfazer registro" }).click();
  marca(183);
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
  marca(184);
  await page.setViewportSize({ width: 320, height: 900 });
  marca(185);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  marca(186);
  const abrirSessao = linha.getByRole("button", { name: "Ver sessão" });
  marca(187);
  await abrirSessao.click();
  marca(188);
  const sessao = page.locator("dialog.estudos-janela-sessao");
  marca(189);
  await expect(sessao).toBeVisible();
  marca(190);
  await expect(page.locator("dialog[open]:not([inert])")).toHaveCount(1);
  marca(191);
  await expect(sessao).toHaveAttribute("open", "");
  marca(192);
  await expect(page.locator('dialog[aria-label="Plano de Cor sintética"]')).toHaveAttribute(
    "inert",
    "",
  );
  marca(196);
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.activeElement?.closest("dialog")?.classList.contains("estudos-janela-sessao"),
      ),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  marca(204);
  await expect(sessao).toBeHidden();
  marca(205);
  await expect(plano).toBeVisible();
  marca(206);
  await expect(abrirSessao).toBeFocused();
  marca(207);
  await abrirSessao.click();
  marca(208);
  await page.evaluate(() => history.back());
  marca(209);
  await expect(sessao).toBeHidden();
  marca(210);
  await expect(plano).toBeVisible();
  marca(211);
  await expect(abrirSessao).toBeFocused();
  marca(212);
  await abrirSessao.click();
  marca(213);
  await expect(sessao).toContainText("Curso do plano sintético");
  marca(214);
  expect((await sessao.boundingBox())?.width).toBeLessThanOrEqual(320);
  marca(215);
  await sessao.getByRole("button", { name: "Ajustar registro" }).click();
  marca(216);
  await sessao.getByLabel("Observação").fill("Anotação sintética");
  marca(217);
  await sessao.getByLabel("Dia", { exact: true }).fill(dia);
  marca(218);
  for (const sair of [
    () => page.keyboard.press("Escape"),
    () => sessao.getByRole("button", { name: "Fechar", exact: true }).click(),
    () => sessao.getByRole("button", { name: "Cancelar", exact: true }).click(),
    () => page.evaluate(() => history.back()),
  ]) {
    await sair();
    await expect(sessao.getByRole("alert")).toContainText("Descartar as alterações?");
    await sessao.getByRole("button", { name: "Continuar editando" }).click();
    await expect(sessao.getByLabel("Observação")).toHaveValue("Anotação sintética");
  }
  await sessao.getByLabel("Observação").focus();
  marca(230);
  await page.keyboard.press("Escape");
  marca(231);
  await expect(sessao.getByRole("button", { name: "Continuar editando" })).toBeFocused();
  marca(232);
  await page.keyboard.press("Escape");
  marca(233);
  await expect(sessao.getByRole("button", { name: "Continuar editando" })).toBeFocused();
  marca(234);
  await sessao.getByRole("button", { name: "Continuar editando" }).click();
  marca(235);
  await expect(sessao.getByLabel("Observação")).toBeFocused();
  marca(236);
  const avisosDeSaida = ouvirAvisosDeSaida(page);
  marca(237);
  await page.evaluate(() => window.location.assign("/tarefas"));
  marca(238);
  await expect.poll(() => avisosDeSaida).toEqual(["beforeunload"]);
  marca(239);
  await expect(sessao.getByLabel("Observação")).toHaveValue("Anotação sintética");
  marca(240);
  let registrosEnviados = 0;
  marca(241);
  page.on("request", (pedido) => {
    if (
      pedido.url().includes("/api/v1/comandos") &&
      pedido.method() === "POST" &&
      pedido.postDataJSON()?.command === "registrarSessaoEstudo"
    )
      registrosEnviados++;
  });
  marca(249);
  const enviada = page.waitForRequest(
    (pedido) =>
      pedido.url().includes("/api/v1/comandos") &&
      pedido.postDataJSON()?.command === "registrarSessaoEstudo",
  );
  marca(254);
  const liberarEnvio = await app.segurarEnvio();
  marca(255);
  try {
    const concluir = sessao.getByRole("button", { name: "Concluir sessão" });
    await concluir.click();
    await expect(concluir).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(sessao).toBeVisible();
    await expect(sessao.getByLabel("Observação")).toHaveValue("Anotação sintética");
    await enviada;
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    await expect(page.locator("[data-com-conta][data-sessao-por-conferir]").first()).toBeAttached();
  } finally {
    await liberarEnvio();
  }
  await expect(sessao.getByText("Sessão registrada.")).toBeAttached();
  marca(275);
  await expect(
    sessao.getByRole("button", { name: "Concluir sessão", includeHidden: true }),
  ).toHaveCount(0);
  marca(278);
  expect(registrosEnviados).toBe(1);
  marca(279);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  marca(286);
  await expect(sessao).toBeHidden();
  marca(287);
  await expect(abrirSessao).toBeFocused();
  marca(288);
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  marca(289);
  await abrirSessao.click();
  marca(290);
  const correcao = page.locator("dialog.estudos-janela-sessao");
  marca(291);
  await correcao.getByRole("button", { name: "Corrigir registro" }).click();
  marca(292);
  await correcao.getByLabel("Minutos").fill("15");
  marca(293);
  await correcao.getByRole("button", { name: "Salvar correção" }).click();
  marca(294);
  await expect(correcao).toBeHidden();
  marca(295);
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  marca(296);
  await abrirSessao.click();
  marca(297);
  const desfazer = page.locator("dialog.estudos-janela-sessao");
  marca(298);
  await expect(desfazer.getByRole("button", { name: "Registrar outra sessão" })).toBeVisible();
  marca(299);
  await desfazer.getByRole("button", { name: "Desfazer registro" }).click();
  marca(300);
  await expect(desfazer.getByRole("button", { name: "Desfazer registro" })).toHaveCount(0);
  marca(301);
  await expect(desfazer.getByRole("button", { name: "Corrigir registro" })).toHaveCount(0);
  marca(302);
  await desfazer.getByRole("button", { name: "Ajustar registro" }).click();
  marca(303);
  await desfazer.getByLabel("Dia", { exact: true }).fill(dia);
  marca(304);
  await desfazer.getByRole("button", { name: "Concluir sessão" }).click();
  marca(305);
  await expect(desfazer).toBeHidden();
  marca(306);
  await linha.getByRole("button", { name: "Desfazer registro" }).click();
  marca(307);
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
  marca(308);
  await linha.getByRole("button", { name: "Iniciar sessão" }).click();
  marca(309);
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  marca(310);
  await linha.getByLabel("Observação").fill("Encerramento em andamento");
  marca(311);
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  marca(312);
  await expect(linha.getByLabel("Observação")).toHaveValue("Encerramento em andamento");
  marca(313);
  await linha.getByRole("button", { name: "Cancelar", exact: true }).click();
  marca(314);
  await expect(linha.getByRole("alert")).toContainText("Descartar as alterações?");
  marca(315);
  await linha.getByRole("button", { name: "Continuar editando" }).click();
  marca(316);
  await expect(linha.getByLabel("Observação")).toHaveValue("Encerramento em andamento");
  marca(317);
  await linha.getByRole("button", { name: "Pausar", exact: true }).click();
  marca(318);
  await expect(linha.getByLabel("Observação")).toHaveValue("Encerramento em andamento");
  marca(319);
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  marca(320);
  await expect(linha.getByLabel("Observação")).toBeHidden();
  marca(321);
  await expect(linha.getByText(/mudou em outro aparelho/)).toHaveCount(0);
  marca(322);
  await linha.getByRole("button", { name: "Iniciar sessão" }).click();
  marca(323);
  await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
  marca(324);
  const agora = await page.evaluate(() => Date.now());
  marca(325);
  await page.clock.setFixedTime(new Date(agora - 86_400_000));
  marca(326);
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  marca(327);
  await expect(linha.getByRole("alert")).toContainText("Confira o relógio");
  marca(328);
  await linha.getByLabel("Observação").fill("Texto com relógio incorreto");
  marca(329);
  await page.keyboard.press("Escape");
  marca(330);
  await expect(
    plano.getByRole("alert").filter({ hasText: "Descartar as alterações?" }),
  ).toBeVisible();
  marca(333);
  await plano.getByRole("button", { name: "Continuar editando" }).click();
  marca(334);
  await expect(linha.getByLabel("Observação")).toHaveValue("Texto com relógio incorreto");
  marca(335);
  console.log(JSON.stringify({ sonda: "tempo", total: Math.round((Date.now() - t0) / 1000), lentos }));
});

test("registra no dia atual mesmo quando a sessão planejada é de outra semana", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await fixarHoraDasConsultas(page.context());
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Cor sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Criar plano" }).click();
  const janela = page.getByRole("dialog", { name: "Criar plano" });
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await janela.getByLabel("Data da prova").fill(prova);
  await janela.getByLabel("Minutos por dia").fill("60");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  await page.getByRole("button", { name: "Ver plano" }).click();
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  const outraSemana = new Date(`${dia}T15:00:00Z`);
  outraSemana.setUTCDate(outraSemana.getUTCDate() - 7);
  const hoje = outraSemana.toISOString().slice(0, 10);
  await page.clock.setFixedTime(outraSemana);
  await linha.getByRole("button", { name: "Ver sessão" }).click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await sessao.getByRole("button", { name: "Concluir sessão" }).click();
  await expect(sessao).toBeHidden();
  await expect(linha.getByRole("button", { name: "Corrigir registro" })).toBeVisible();
  const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const corpo = await resposta.json();
  const registros = corpo.data.items.map((item: { state: string }) => JSON.parse(item.state));
  expect(
    registros.filter(
      (item: { status: string; day: string }) => item.status === "concluida" && item.day === hoje,
    ),
  ).toHaveLength(1);
});

test("confere uma criação aplicada cuja resposta se perdeu antes de aceitar a edição", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Cor sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Criar plano" }).click();
  const janela = page.getByRole("dialog", { name: "Criar plano" });
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await janela.getByLabel("Data da prova").fill(prova);
  await janela.getByLabel("Minutos por dia").fill("60");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  await page.getByRole("button", { name: "Ver plano" }).click();
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  await linha.getByLabel("Observação").fill("Texto A");
  await app.perderProximaResposta();
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toBeVisible();
  await linha.getByLabel("Observação").fill("Texto B");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByText(/Registro confirmado:/)).toContainText("Texto A");
  await expect(linha.getByLabel("Observação")).toHaveValue("Texto B");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByLabel("Observação")).toBeHidden();
  const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
    headers: app.cabecalhos(),
  });
  const registros = (await resposta.json()).data.items as { state: string }[];
  expect(registros).toHaveLength(1);
  const [registro] = registros;
  if (!registro) throw new Error("Registro ausente.");
  expect(JSON.parse(registro.state).note).toBe("Texto B");
  await plano.getByRole("button", { name: "Remover plano" }).click();
  const remover = page.getByRole("dialog", { name: "Remover plano" });
  await remover.getByRole("button", { name: "Remover plano", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("ao cancelar depois da resposta perdida, mostra o registro que chegou", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Cor sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Criar plano" }).click();
  const janela = page.getByRole("dialog", { name: "Criar plano" });
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await janela.getByLabel("Data da prova").fill(prova);
  await janela.getByLabel("Minutos por dia").fill("60");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  await page.getByRole("button", { name: "Ver plano" }).click();
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  await linha.getByLabel("Observação").fill("Registro que chegou");
  await app.perderProximaResposta();
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toBeVisible();
  await linha.getByRole("button", { name: "Cancelar", exact: true }).click();
  await linha.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(linha.getByRole("button", { name: "Corrigir registro" })).toBeVisible();
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Registro que chegou");
});

test("mostra a recusa do serviço ao registrar sessão indisponível", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Cor sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Criar plano" }).click();
  const janela = page.getByRole("dialog", { name: "Criar plano" });
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await janela.getByLabel("Data da prova").fill(prova);
  await janela.getByLabel("Minutos por dia").fill("60");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  await page.getByRole("button", { name: "Ver plano" }).click();
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Observação").fill("Texto sintético");
  await page.route(
    "**/api/v1/comandos",
    (rota) => {
      const pedido = rota.request().postDataJSON();
      if (pedido?.command !== "registrarSessaoEstudo") return rota.fallback();
      return rota.fulfill({
        json: {
          receipt: {
            operation_id: pedido.operation_id,
            entity_id: pedido.entity_id,
            result: "rejected",
            code: "registro_indisponivel",
            message: "Esta sessão não está disponível.",
            version: null,
          },
        },
      });
    },
    { times: 1 },
  );
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Esta sessão não está disponível.");
  await expect(linha.getByLabel("Observação")).toHaveValue("Texto sintético");
});

for (const situacao of ["andando", "concluida"] as const) {
  test(`preserva o rascunho quando outro aparelho muda a sessão ${situacao}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A prova usa o serviço web.");
    await app.abrir();
    await page.getByRole("link", { name: "Estudos", exact: true }).click();
    await page.getByRole("button", { name: "Novo curso" }).click();
    const proposta = page.getByRole("dialog", { name: "Novo curso" });
    await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
    await proposta.getByLabel("Criar caderno").uncheck();
    await proposta.getByRole("button", { name: "Criar", exact: true }).click();
    await page.getByRole("button", { name: "Nova matéria" }).click();
    const materia = page.getByRole("dialog", { name: "Nova matéria" });
    await materia.getByLabel("Nome da matéria").fill("Cor sintética");
    await materia.getByRole("button", { name: "Salvar" }).click();
    await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
    const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
    await aulas.getByLabel("Quantidade").fill("2");
    await aulas.getByRole("button", { name: "Adicionar" }).click();
    await page.getByRole("button", { name: "Criar plano" }).click();
    const janela = page.getByRole("dialog", { name: "Criar plano" });
    const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await janela.getByLabel("Data da prova").fill(prova);
    await janela.getByLabel("Minutos por dia").fill("60");
    await janela.getByRole("button", { name: "Ver prévia" }).click();
    const previa = page.getByRole("dialog", { name: "Prévia do plano" });
    await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
    await page.getByRole("button", { name: "Ver plano" }).click();
    const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
    await plano
      .getByRole("button", { name: /^Fixar / })
      .first()
      .click();
    await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const linha = plano.locator("li[data-dia]").first();
    const dia = await linha.getAttribute("data-dia");
    if (!dia) throw new Error("Sessão sem dia.");
    if (situacao === "andando") {
      await linha.getByRole("button", { name: "Iniciar sessão" }).click();
      await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
    } else {
      await linha.getByRole("button", { name: "Registrar depois" }).click();
      await linha.getByLabel("Dia", { exact: true }).fill(dia);
      await linha.getByRole("button", { name: "Salvar registro" }).click();
      await expect(linha.getByRole("button", { name: "Corrigir registro" })).toBeVisible();
    }
    const ler = async () => {
      const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
        headers: app.cabecalhos(),
      });
      expect(resposta.ok()).toBe(true);
      return (await resposta.json()).data.items as { id: string; version: number; state: string }[];
    };
    const [anterior] = await ler();
    if (!anterior) throw new Error("Sessão ausente na consulta.");
    await linha.getByRole("button", { name: "Ver sessão" }).click();
    const sessao = page.locator("dialog.estudos-janela-sessao");
    await expect(
      sessao.getByRole("button", {
        name: situacao === "andando" ? "Concluir sessão" : "Registrar outra sessão",
      }),
    ).toBeEnabled();
    if (situacao === "andando")
      await sessao.getByRole("button", { name: "Ajustar registro" }).click();
    else await sessao.getByRole("button", { name: "Corrigir registro" }).click();
    await sessao.getByLabel("Observação").fill("Rascunho deste aparelho");
    const remoto = {
      ...JSON.parse(anterior.state),
      status: "concluida",
      started_at: null,
      minutes: 25,
      note: "Registro do outro aparelho",
    };
    const alteracao = await page.request.post("/api/v1/comandos", {
      headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        created_at: new Date().toISOString(),
        operation_id: crypto.randomUUID(),
        entity_id: anterior.id,
        command: situacao === "andando" ? "encerrarSessaoEstudo" : "corrigirSessaoEstudo",
        observed_version: anterior.version,
        after: null,
        changes: { state: { seen: anterior.state, next: JSON.stringify(remoto) } },
      },
    });
    expect(await alteracao.json()).toMatchObject({ receipt: { result: "applied" } });
    const leitura = page.waitForResponse((resposta) =>
      resposta.url().includes("/api/v1/consultas/sessoesDeEstudo"),
    );
    await page.evaluate(() => window.dispatchEvent(new Event("sessao-de-estudo-atualizada")));
    await leitura;
    const envio = page.waitForRequest(
      (pedido) => pedido.url().includes("/api/v1/comandos") && pedido.method() === "POST",
    );
    await sessao
      .getByRole("button", { name: situacao === "andando" ? "Concluir sessão" : "Salvar correção" })
      .click();
    const pedido = (await envio).postDataJSON();
    expect(pedido.entity_id).toBe(anterior.id);
    expect(pedido.observed_version).toBe(anterior.version);
    await expect(sessao.getByRole("alert")).toContainText("outro aparelho");
    await expect(sessao.getByLabel("Observação")).toHaveValue("Rascunho deste aparelho");
    const depois = await ler();
    expect(depois).toHaveLength(1);
    const [guardada] = depois;
    if (!guardada) throw new Error("Sessão ausente depois da recusa.");
    expect(JSON.parse(guardada.state).note).toBe("Registro do outro aparelho");
    await expect(sessao.getByText(/Outro aparelho registrou:/)).toContainText("25 minutos");
    await expect(sessao.getByText(/Outro aparelho registrou:/)).toContainText(
      "Registro do outro aparelho",
    );
    await expect(sessao.getByLabel("Minutos")).toHaveValue("25");
    await sessao.getByRole("button", { name: "Salvar correção" }).click();
    await expect(sessao).toBeHidden();
    const salvas = await ler();
    expect(salvas).toHaveLength(1);
    const [salva] = salvas;
    if (!salva) throw new Error("Sessão ausente após a correção.");
    expect(JSON.parse(salva.state)).toMatchObject({ note: "Rascunho deste aparelho", minutes: 25 });
  });
}

for (const situacao of ["andando", "concluida"] as const) {
  test(`o formulário do plano preserva a sessão ${situacao} alterada em outro aparelho`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A prova usa o serviço web.");
    await app.abrir();
    await page.getByRole("link", { name: "Estudos", exact: true }).click();
    await page.getByRole("button", { name: "Novo curso" }).click();
    const proposta = page.getByRole("dialog", { name: "Novo curso" });
    await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
    await proposta.getByLabel("Criar caderno").uncheck();
    await proposta.getByRole("button", { name: "Criar", exact: true }).click();
    await page.getByRole("button", { name: "Nova matéria" }).click();
    const materia = page.getByRole("dialog", { name: "Nova matéria" });
    await materia.getByLabel("Nome da matéria").fill("Cor sintética");
    await materia.getByRole("button", { name: "Salvar" }).click();
    await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
    const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
    await aulas.getByLabel("Quantidade").fill("2");
    await aulas.getByRole("button", { name: "Adicionar" }).click();
    await page.getByRole("button", { name: "Criar plano" }).click();
    const janela = page.getByRole("dialog", { name: "Criar plano" });
    const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await janela.getByLabel("Data da prova").fill(prova);
    await janela.getByLabel("Minutos por dia").fill("60");
    await janela.getByRole("button", { name: "Ver prévia" }).click();
    const previa = page.getByRole("dialog", { name: "Prévia do plano" });
    await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
    await page.getByRole("button", { name: "Ver plano" }).click();
    const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
    await plano
      .getByRole("button", { name: /^Fixar / })
      .first()
      .click();
    await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const linha = plano.locator("li[data-dia]").first();
    const dia = await linha.getAttribute("data-dia");
    if (!dia) throw new Error("Sessão sem dia.");
    if (situacao === "andando") {
      await linha.getByRole("button", { name: "Iniciar sessão" }).click();
      await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
    } else {
      await linha.getByRole("button", { name: "Registrar depois" }).click();
      await linha.getByLabel("Dia", { exact: true }).fill(dia);
      await linha.getByRole("button", { name: "Salvar registro" }).click();
      await expect(linha.getByRole("button", { name: "Corrigir registro" })).toBeVisible();
    }
    const ler = async () => {
      const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
        headers: app.cabecalhos(),
      });
      expect(resposta.ok()).toBe(true);
      return (await resposta.json()).data.items as { id: string; version: number; state: string }[];
    };
    const [anterior] = await ler();
    if (!anterior) throw new Error("Sessão ausente na consulta.");
    await linha
      .getByRole("button", {
        name: situacao === "andando" ? "Encerrar" : "Corrigir registro",
        exact: true,
      })
      .click();
    await linha.getByLabel("Observação").fill("Rascunho deste aparelho");
    const remoto = {
      ...JSON.parse(anterior.state),
      status: "concluida",
      started_at: null,
      minutes: 25,
      note: "Registro do outro aparelho",
    };
    const alteracao = await page.request.post("/api/v1/comandos", {
      headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        created_at: new Date().toISOString(),
        operation_id: crypto.randomUUID(),
        entity_id: anterior.id,
        command: situacao === "andando" ? "encerrarSessaoEstudo" : "corrigirSessaoEstudo",
        observed_version: anterior.version,
        after: null,
        changes: { state: { seen: anterior.state, next: JSON.stringify(remoto) } },
      },
    });
    expect(await alteracao.json()).toMatchObject({ receipt: { result: "applied" } });
    const leitura = page.waitForResponse((resposta) =>
      resposta.url().includes("/api/v1/consultas/sessoesDeEstudo"),
    );
    await page.evaluate(() => window.dispatchEvent(new Event("sessao-de-estudo-atualizada")));
    await leitura;
    const envio = page.waitForRequest(
      (pedido) => pedido.url().includes("/api/v1/comandos") && pedido.method() === "POST",
    );
    await linha.getByRole("button", { name: "Salvar registro" }).click();
    const pedido = (await envio).postDataJSON();
    expect(pedido.entity_id).toBe(anterior.id);
    expect(pedido.observed_version).toBe(anterior.version);
    await expect(linha.getByRole("alert")).toContainText("outro aparelho");
    await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho deste aparelho");
    const depois = await ler();
    expect(depois).toHaveLength(1);
    const [guardada] = depois;
    if (!guardada) throw new Error("Sessão ausente depois da recusa.");
    expect(JSON.parse(guardada.state).note).toBe("Registro do outro aparelho");
    await expect(linha.getByText(/Outro aparelho registrou:/)).toContainText("25 minutos");
    await expect(linha.getByText(/Outro aparelho registrou:/)).toContainText(
      "Registro do outro aparelho",
    );
    await expect(linha.getByLabel("Minutos")).toHaveValue("25");
    await linha.getByRole("button", { name: "Salvar registro" }).click();
    await expect(linha.getByLabel("Observação")).toBeHidden();
    const salvas = await ler();
    expect(salvas).toHaveLength(1);
    const [salva] = salvas;
    if (!salva) throw new Error("Sessão ausente após a correção.");
    expect(JSON.parse(salva.state)).toMatchObject({ note: "Rascunho deste aparelho", minutes: 25 });
  });
}

for (const situacao of ["pausada", "desfeita"] as const) {
  test(`o formulário responde à sessão ${situacao} em outro aparelho`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A prova usa o serviço web.");
    await app.abrir();
    await page.getByRole("link", { name: "Estudos", exact: true }).click();
    await page.getByRole("button", { name: "Novo curso" }).click();
    const proposta = page.getByRole("dialog", { name: "Novo curso" });
    await proposta.getByLabel("Nome do curso").fill("Curso do plano sintético");
    await proposta.getByLabel("Criar caderno").uncheck();
    await proposta.getByRole("button", { name: "Criar", exact: true }).click();
    await page.getByRole("button", { name: "Nova matéria" }).click();
    const materia = page.getByRole("dialog", { name: "Nova matéria" });
    await materia.getByLabel("Nome da matéria").fill("Cor sintética");
    await materia.getByRole("button", { name: "Salvar" }).click();
    await page.getByRole("button", { name: "Adicionar aulas a Cor sintética" }).click();
    const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
    await aulas.getByLabel("Quantidade").fill("2");
    await aulas.getByRole("button", { name: "Adicionar" }).click();
    await page.getByRole("button", { name: "Criar plano" }).click();
    const janela = page.getByRole("dialog", { name: "Criar plano" });
    const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await janela.getByLabel("Data da prova").fill(prova);
    await janela.getByLabel("Minutos por dia").fill("60");
    await janela.getByRole("button", { name: "Ver prévia" }).click();
    const previa = page.getByRole("dialog", { name: "Prévia do plano" });
    await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
    await page.getByRole("button", { name: "Ver plano" }).click();
    const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
    await plano
      .getByRole("button", { name: /^Fixar / })
      .first()
      .click();
    await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const linha = plano.locator("li[data-dia]").first();
    const dia = await linha.getAttribute("data-dia");
    if (!dia) throw new Error("Sessão sem dia.");
    if (situacao === "pausada") {
      await linha.getByRole("button", { name: "Iniciar sessão" }).click();
      await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
    } else {
      await linha.getByRole("button", { name: "Registrar depois" }).click();
      await linha.getByLabel("Dia", { exact: true }).fill(dia);
      await linha.getByLabel("Minutos").fill("25");
      await linha.getByLabel("Observação").fill("Registro do outro aparelho");
      await linha.getByRole("button", { name: "Salvar registro" }).click();
      await expect(linha.getByRole("button", { name: "Corrigir registro" })).toBeVisible();
    }
    const ler = async () => {
      const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
        headers: app.cabecalhos(),
      });
      expect(resposta.ok()).toBe(true);
      return (await resposta.json()).data.items as { id: string; version: number; state: string }[];
    };
    const [anterior] = await ler();
    if (!anterior) throw new Error("Sessão ausente na consulta.");
    await linha
      .getByRole("button", {
        name: situacao === "pausada" ? "Encerrar" : "Corrigir registro",
        exact: true,
      })
      .click();
    await linha.getByLabel("Observação").fill("Rascunho deste aparelho");
    const remoto = {
      ...JSON.parse(anterior.state),
      status: situacao,
      started_at: null,
      accumulated_ms: 1_500_000,
      minutes: situacao === "pausada" ? null : 25,
      note: "Registro do outro aparelho",
    };
    const alteracao = await page.request.post("/api/v1/comandos", {
      headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        created_at: new Date().toISOString(),
        operation_id: crypto.randomUUID(),
        entity_id: anterior.id,
        command: situacao === "pausada" ? "pausarSessaoEstudo" : "desfazerSessaoEstudo",
        observed_version: anterior.version,
        after: null,
        changes: { state: { seen: anterior.state, next: JSON.stringify(remoto) } },
      },
    });
    expect(await alteracao.json()).toMatchObject({ receipt: { result: "applied" } });
    const leitura = page.waitForResponse((resposta) =>
      resposta.url().includes("/api/v1/consultas/sessoesDeEstudo"),
    );
    await page.evaluate(() => window.dispatchEvent(new Event("sessao-de-estudo-atualizada")));
    await leitura;
    const envio = page.waitForRequest(
      (pedido) => pedido.url().includes("/api/v1/comandos") && pedido.method() === "POST",
    );
    await linha.getByRole("button", { name: "Salvar registro" }).click();
    const pedido = (await envio).postDataJSON();
    expect(pedido.entity_id).toBe(anterior.id);
    expect(pedido.observed_version).toBe(anterior.version);
    await expect(linha.getByRole("alert")).toContainText("outro aparelho");
    await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho deste aparelho");
    await expect(linha.getByText(/Outro aparelho registrou:/)).toContainText("25 minutos");
    await expect(linha.getByLabel("Minutos")).toHaveValue("25");
    if (situacao === "desfeita") {
      await expect(linha.getByRole("alert")).toContainText("desfeita");
      await expect(linha.getByRole("button", { name: "Salvar registro" })).toBeDisabled();
      await linha.getByRole("button", { name: "Registrar novamente" }).click();
    }
    const envioNovo =
      situacao === "desfeita"
        ? page.waitForRequest(
            (pedido) => pedido.url().includes("/api/v1/comandos") && pedido.method() === "POST",
          )
        : null;
    await linha.getByRole("button", { name: "Salvar registro" }).click();
    if (envioNovo) expect((await envioNovo).postDataJSON().entity_id).not.toBe(anterior.id);
    await expect(linha.getByLabel("Observação")).toBeHidden();
    const salvas = await ler();
    const concluidas = salvas.filter((item) => JSON.parse(item.state).status === "concluida");
    expect(concluidas).toHaveLength(1);
    const [salva] = concluidas;
    if (!salva) throw new Error("Sessão concluída ausente.");
    expect(JSON.parse(salva.state)).toMatchObject({ note: "Rascunho deste aparelho", minutes: 25 });
  });
}

test("a tarefa de estudo abre o projeto do seu curso e não oferece projeto ausente", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova controla as respostas do serviço web.");
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const novoProjeto = page.getByRole("dialog", { name: "Novo projeto" });
  const nomeProjeto = "Projeto sintético para a sessão";
  await novoProjeto.getByLabel("Nome do projeto").fill(nomeProjeto);
  const pedidoDoProjeto = page.waitForRequest(
    (pedido) =>
      pedido.url().includes("/api/v1/comandos") &&
      pedido.method() === "POST" &&
      pedido.postDataJSON()?.command === "criarProjeto",
  );
  await novoProjeto.getByRole("button", { name: "Salvar", exact: true }).click();
  const projeto = (await pedidoDoProjeto).postDataJSON().entity_id as string;
  await expect(novoProjeto).toBeHidden();
  await expect(page.getByText(nomeProjeto, { exact: true }).first()).toBeVisible();
  const sessaoCom = "00000000-0000-4000-8000-000000000101";
  const sessaoSem = "00000000-0000-4000-8000-000000000102";
  const cursoCom = "00000000-0000-4000-8000-000000000201";
  const cursoSem = "00000000-0000-4000-8000-000000000202";
  const materia = "00000000-0000-4000-8000-000000000301";
  const plano = (course_id: string, id: string) => ({
    course_id,
    subject_id: materia,
    exam_on: "2027-01-30",
    minutes_per_day: 60,
    weekdays: [1, 2, 3, 4, 5],
    from: 480,
    to: 1320,
    removed: [],
    sessions: [
      {
        id,
        date: "2026-12-27",
        start: 600,
        minutes: 30,
        kind: "revisao_fim",
        lesson_id: null,
        part: 1,
        parts: 1,
        fixed: false,
      },
    ],
  });
  const curso = (project_id: string | null) => ({
    name: "Curso sintético",
    project_id,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Matéria sintética",
        subject: "Revisão sintética",
        status: "a_comecar",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: [],
      },
    ],
  });
  await page.route("**/api/v1/consultas/planos**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          items: [
            {
              id: "00000000-0000-4000-8000-000000000501",
              version: 1,
              state: JSON.stringify(plano(cursoCom, sessaoCom)),
            },
            {
              id: "00000000-0000-4000-8000-000000000502",
              version: 1,
              state: JSON.stringify(plano(cursoSem, sessaoSem)),
            },
          ],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/cursos**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          items: [
            { id: cursoCom, version: 1, state: JSON.stringify(curso(projeto)), deleted: false },
            { id: cursoSem, version: 1, state: JSON.stringify(curso(null)), deleted: false },
          ],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/listaDeTarefas**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          tarefas: [
            {
              id: sessaoSem,
              version: 1,
              title: "Sessão sem projeto",
              description: "",
              due_on: null,
              status: "open",
              source: { id: "estudos", name: "Estudos", original_status: "A fazer" },
            },
            {
              id: sessaoCom,
              version: 1,
              title: "Sessão com projeto",
              description: "",
              due_on: null,
              status: "open",
              source: { id: "estudos", name: "Estudos", original_status: "A fazer" },
            },
          ],
          sources: [{ id: "estudos", name: "Estudos" }],
        },
      },
    }),
  );
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Sessão sem projeto", exact: true }).click();
  let detalhe = page.getByRole("dialog", { name: "Tarefa de Estudos" });
  await expect(detalhe.locator(".sessao-de-estudo")).toBeVisible();
  await expect(detalhe.getByText("Carregando projeto…")).toHaveCount(0);
  await expect(detalhe.locator("footer").getByRole("button", { name: "Ver projeto" })).toHaveCount(
    0,
  );
  await detalhe.getByRole("button", { name: "Registrar depois" }).click();
  await detalhe.getByLabel("Observação").fill("Rascunho no detalhe");
  for (const sair of [
    () => page.keyboard.press("Escape"),
    () => detalhe.locator("footer").getByRole("button", { name: "Voltar" }).click(),
  ]) {
    await sair();
    await expect(detalhe.getByRole("alert")).toContainText("Descartar as alterações?");
    await detalhe.getByRole("button", { name: "Continuar editando" }).click();
    await expect(detalhe.getByLabel("Observação")).toHaveValue("Rascunho no detalhe");
  }
  await detalhe.locator("footer").getByRole("button", { name: "Voltar" }).click();
  await detalhe.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(detalhe).toBeHidden();
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  const alca = page.getByRole("button", { name: "Mover Sessão sem projeto" });
  await alca.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  const acao = page.getByRole("dialog", { name: "Sessão de estudo" });
  await acao.getByRole("button", { name: "Registrar depois" }).click();
  await acao.getByLabel("Observação").fill("Rascunho na tarefa");
  for (const sair of [
    async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    },
    () => page.evaluate(() => history.back()),
    () => acao.getByRole("button", { name: "Voltar", exact: true }).click(),
  ]) {
    await sair();
    await expect(acao.getByRole("alert")).toContainText("Descartar as alterações?");
    await acao.getByRole("button", { name: "Continuar editando" }).click();
    await expect(acao.getByLabel("Observação")).toHaveValue("Rascunho na tarefa");
  }
  await acao.getByRole("button", { name: "Voltar", exact: true }).click();
  await acao.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(acao).toBeHidden();
  await expect(alca).toBeFocused();
  const inicio = await page.evaluate(() => new Date(Date.now() - 60_000).toISOString());
  let sessaoLida = {
    id: "00000000-0000-4000-8000-000000000901",
    version: 1,
    state: JSON.stringify({
      course_id: cursoSem,
      subject_id: materia,
      lesson_id: null,
      plan_id: "00000000-0000-4000-8000-000000000502",
      planned_id: sessaoSem,
      day: "2026-12-27",
      status: "andando",
      accumulated_ms: 0,
      started_at: inicio,
      minutes: null,
      complete_lesson: false,
      note: "",
    }),
  };
  await page.route("**/api/v1/consultas/sessoesDeEstudo**", (rota) =>
    rota.fulfill({ json: { data: { items: [sessaoLida] } } }),
  );
  await page.route("**/api/v1/comandos", (rota) => {
    const pedido = rota.request().postDataJSON();
    if (!["pausarSessaoEstudo", "encerrarSessaoEstudo"].includes(pedido?.command))
      return rota.fallback();
    sessaoLida = {
      ...sessaoLida,
      version: sessaoLida.version + 1,
      state: pedido.changes.state.next,
    };
    return rota.fulfill({
      json: {
        receipt: {
          operation_id: pedido.operation_id,
          entity_id: pedido.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: sessaoLida.version,
        },
      },
    });
  });
  await alca.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await acao.getByRole("button", { name: "Encerrar", exact: true }).click();
  await acao.getByLabel("Observação").fill("Texto durante pausa");
  await acao.getByRole("button", { name: "Pausar", exact: true }).click();
  await expect(acao).toBeVisible();
  await expect(acao.getByLabel("Observação")).toHaveValue("Texto durante pausa");
  await acao.getByRole("button", { name: "Salvar registro" }).click();
  await expect(acao).toBeHidden();
  await page.unroute("**/api/v1/comandos");
  await page.unroute("**/api/v1/consultas/sessoesDeEstudo**");
  await page.getByRole("button", { name: "Lista", exact: true }).click();
  await page.getByRole("button", { name: "Sessão com projeto", exact: true }).click();
  detalhe = page.getByRole("dialog", { name: "Tarefa de Estudos" });
  await detalhe.locator("footer").getByRole("button", { name: "Ver projeto" }).click();
  await expect(detalhe).toBeHidden();
  await expect(page).toHaveURL(`/projetos?projeto=${projeto}`);
  await expect(page.getByRole("heading", { name: nomeProjeto, exact: true })).toBeVisible();
});

test("mostra aulas sem plano na ordem das matérias e limita a quatro linhas", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const curso = page.getByRole("dialog", { name: "Novo curso" });
  await curso.getByLabel("Nome do curso").fill("Curso sintético sem plano");
  await curso.getByLabel("Criar caderno").uncheck();
  await curso.getByRole("button", { name: "Criar", exact: true }).click();
  for (const nome of ["Primeira matéria", "Segunda matéria"]) {
    await page.getByRole("button", { name: "Nova matéria" }).click();
    const janela = page.getByRole("dialog", { name: "Nova matéria" });
    await janela.getByLabel("Nome da matéria").fill(nome);
    await janela.getByRole("button", { name: "Salvar" }).click();
    await page.getByRole("button", { name: `Adicionar aulas a ${nome}` }).click();
    const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
    await aulas.getByLabel("Quantidade").fill("3");
    await aulas.getByRole("button", { name: "Adicionar" }).click();
  }
  const bloco = page.getByRole("region", { name: "Aulas e revisões" });
  const linhas = bloco.locator("li");
  await expect(linhas).toHaveCount(4);
  await expect(linhas.nth(0)).toContainText("Primeira matéria");
  await expect(linhas.nth(2)).toContainText("Primeira matéria");
  await expect(linhas.nth(3)).toContainText("Segunda matéria");
  await linhas.first().getByRole("button", { name: "Concluir Aula 1" }).click();
  await expect(linhas).toHaveCount(4);
  await expect(linhas.nth(1)).toContainText("Primeira matéria");
  await expect(linhas.nth(2)).toContainText("Segunda matéria");
});
