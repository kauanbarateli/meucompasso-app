// capturas: MS-14 --project=memoria
import { fileURLToPath } from "node:url";
import { diaCivil, somarDias } from "@app/base/tempo";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Casca, expect, fixarHoraDasConsultas, ouvirAvisosDeSaida, test } from "./casca.ts";

/** Prepara pelo serviço o curso que não é objeto da prova de tela. */
async function prepararCurso(page: Page, app: Casca) {
  await app.abrir();
  const curso = crypto.randomUUID();
  const materia = crypto.randomUUID();
  const state = JSON.stringify({
    name: "Curso do plano sintético",
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Cor sintética",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: ["Aula 1", "Aula 2"].map((name) => ({
          id: crypto.randomUUID(),
          name,
          minutes: 30,
          completed: false,
        })),
      },
    ],
  });
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      created_at: new Date().toISOString(),
      operation_id: crypto.randomUUID(),
      entity_id: curso,
      command: "aceitarCurso",
      observed_version: null,
      after: null,
      changes: { state: { next: state }, notebook_name: { next: null } },
    },
  });
  expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
  return { curso, materia };
}

/** Aceita uma prévia real sem percorrer o formulário, para as provas da sessão. */
async function prepararPlano(page: Page, app: Casca) {
  const { curso, materia } = await prepararCurso(page, app);
  const janela = {
    course_id: curso,
    subject_id: materia,
    exam_on: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
    minutes_per_day: 60,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: 480,
    to: 1320,
    removed: [],
  };
  const resposta = await page.request.post("/api/v1/consultas/previaDoPlano", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: { pedido: JSON.stringify({ ...janela, plan_id: null }) },
  });
  const previa = (await resposta.json()).data as {
    status: string;
    sessions: Record<string, unknown>[];
  };
  expect(previa.status).toBe("calculada");
  const sessions = previa.sessions.map(({ title: _, ...sessao }) => ({
    id: crypto.randomUUID(),
    ...sessao,
  }));
  expect(sessions.length).toBeGreaterThan(0);
  const aceite = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      created_at: new Date().toISOString(),
      operation_id: crypto.randomUUID(),
      entity_id: crypto.randomUUID(),
      command: "aceitarPlano",
      observed_version: null,
      after: null,
      changes: { state: { next: JSON.stringify({ ...janela, sessions }) } },
    },
  });
  expect(await aceite.json()).toMatchObject({ receipt: { result: "applied" } });
  await page.goto("/estudos");
  await page.getByRole("button", { name: "Ver plano" }).click();
}

test("cria curso, matérias e aulas e mostra a base por aulas", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Meta semanal" })).toBeVisible();
  await expect(page.getByText("Sem plano de estudos.")).toBeVisible();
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
  const barraDoCurso = page.getByRole("progressbar", { name: "Progresso do curso" });
  const barraDaMateria = page.getByRole("progressbar", {
    name: "Progresso de Tipografia sintética",
  });
  for (const barra of [barraDoCurso, barraDaMateria]) {
    const proporcao = await barra.evaluate((elemento) => {
      const largura = elemento.getBoundingClientRect().width;
      const disponivel = elemento.parentElement?.getBoundingClientRect().width ?? 0;
      return largura / disponivel;
    });
    expect(proporcao).toBeGreaterThan(0.2);
  }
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

test("cria o plano e confere a prévia e os blocos", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararCurso(page, app);
  await page.goto("/estudos");
  const criarPlano = page.getByRole("button", { name: "Criar plano" });
  await criarPlano.click();
  const janela = page.getByRole("dialog", { name: "Criar plano de estudos" });
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(criarPlano).toBeFocused();
  await criarPlano.click();
  // O quadro 21-6840 tem Cancelar já aqui, e as ações aparecem sem rolar, também em 320.
  const tela = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 568 });
  for (const nome of ["Cancelar", "Ver prévia"])
    await expect(janela.getByRole("button", { name: nome })).toBeInViewport({ ratio: 1 });
  if (tela) await page.setViewportSize(tela);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(criarPlano).toBeFocused();
  await criarPlano.click();
  // Dias, horário e aulas ficam recolhidos, e abrem quando há erro.
  const ajustes = janela.getByText("Ajustar dias e aulas");
  const dias = janela.getByRole("group", { name: "Dias da semana" });
  await expect(dias).toBeHidden();
  const prova = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await janela.getByLabel("Data da prova").fill(prova);
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Data da prova")).toHaveValue(prova);
  await ajustes.click();
  for (const nome of ["Seg", "Ter", "Qua", "Qui", "Sex"])
    await dias.getByRole("checkbox", { name: nome }).uncheck();
  // Entre fechar o grupo e pedir a prévia nada mais muda: o erro tem de abri-lo sozinho.
  // Duas vezes, porque na segunda o aviso já está na tela.
  for (let vez = 0; vez < 2; vez++) {
    await ajustes.click();
    await expect(dias).toBeHidden();
    await janela.getByRole("button", { name: "Ver prévia" }).click();
    await expect(janela.getByRole("alert")).toHaveText("Escolha ao menos um dia da semana.");
    await expect(dias).toBeVisible();
  }
  for (const nome of ["Seg", "Ter", "Qua", "Qui", "Sex"])
    await dias.getByRole("checkbox", { name: nome }).check();
  await janela.getByLabel("Minutos por dia").fill("60");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const previa = page.getByRole("dialog", { name: "Prévia do plano" });
  await previa.getByRole("button", { name: "Fechar" }).click();
  await expect(janela.getByRole("button", { name: "Ver prévia" })).toBeFocused();
  const calculo = page.waitForResponse("**/api/v1/consultas/previaDoPlano");
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const { data } = (await (await calculo).json()) as {
    data: { sessions: { date: string; minutes: number }[] };
  };
  await previa.getByRole("button", { name: "Adicionar à Agenda" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  // A meta pede só o que o plano pôs na semana de agora, que começa na segunda. Quanto é depende
  // do dia em que o plano nasce: numa sexta sobra um dia, no fim de semana nenhum.
  const hoje = diaCivil(
    await page.evaluate(() =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()),
    ),
  );
  const segunda = somarDias(hoje, -((new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7));
  const daSemana = data.sessions.filter(
    (sessao) => sessao.date >= segunda && sessao.date < somarDias(segunda, 7),
  );
  const diasDaMeta = new Set(daSemana.map((sessao) => sessao.date)).size;
  const minutosDaMeta = daSemana.reduce((soma, sessao) => soma + sessao.minutes, 0);
  const meta = page.getByRole("region", { name: "Meta semanal" });
  await expect(
    meta.getByText(`0 de ${diasDaMeta} ${diasDaMeta === 1 ? "dia" : "dias"}`, { exact: true }),
  ).toBeVisible();
  await expect(
    meta.getByText(`0 de ${minutosDaMeta} minutos estudados`, { exact: true }),
  ).toBeVisible();
  const proximas = page.getByRole("region", { name: "Aulas e revisões" });
  await expect(proximas.getByRole("button", { name: /Aula 1/ }).first()).toBeVisible();
  await proximas
    .getByRole("button", { name: /Aula 1/ })
    .first()
    .click();
  const janelaDaProxima = page.locator("dialog.estudos-janela-sessao");
  await expect(janelaDaProxima).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janelaDaProxima).toBeHidden();
});

test("fixa a sessão e devolve o foco no plano", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  await page
    .getByRole("dialog", { name: "Plano de Cor sintética" })
    .getByRole("button", { name: "Fechar", exact: true })
    .click();
  // Nome exato: "Remover plano" contém "Ver plano", e a janela pode ainda estar fechando.
  const verPlano = page.getByRole("button", { name: "Ver plano", exact: true });
  await verPlano.click();
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  await plano.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(verPlano).toBeFocused();
  await verPlano.click();
  await plano.getByRole("button", { name: "Remover plano" }).click();
  await page
    .getByRole("dialog", { name: "Remover plano" })
    .getByRole("button", { name: "Fechar" })
    .click();
  await expect(plano.getByRole("button", { name: "Remover plano" })).toBeFocused();
  await plano
    .getByRole("button", { name: /^Fixar / })
    .first()
    .click();
  await expect(plano.getByRole("button", { name: /^Fixar / }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("protege o rascunho e registra no plano", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Observação").fill("Rascunho no plano");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
  await plano.getByRole("button", { name: "Remover plano" }).click();
  await expect(plano.getByRole("alert")).toContainText("Descartar as alterações?");
  await plano.getByRole("button", { name: "Continuar editando" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho no plano");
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
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  await linha.getByLabel("Minutos").fill("241");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Mais de quatro horas");
  await linha.getByLabel("Minutos").fill("30");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  const semana = linha.locator("xpath=../..");
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
});

test("corrige e desfaz registro no plano", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  await linha.getByLabel("Minutos").fill("30");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  const semana = linha.locator("xpath=../..");
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  await linha.getByLabel("Observação").fill("Correção em andamento");
  await expect(linha.getByRole("button", { name: "Desfazer registro" })).toBeDisabled();
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Correção em andamento");
  await linha.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(linha.getByRole("alert")).toContainText("Descartar as alterações?");
  await linha.getByRole("button", { name: "Continuar editando" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Correção em andamento");
  await linha.getByLabel("Observação").fill("");
  await linha.getByLabel("Minutos").fill("15");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  await linha.getByRole("button", { name: "Desfazer registro" }).click();
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
});

test("protege a janela da sessão nas saídas", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const abrirSessao = linha.getByRole("button", { name: "Ver sessão" });
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Observação").fill("Rascunho da semana");
  await abrirSessao.click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await expect(sessao).toBeVisible();
  await expect(page.locator("dialog[open]:not([inert])")).toHaveCount(1);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await expect(page.locator('dialog[aria-label="Plano de Cor sintética"]')).toBeHidden();
  await expect(sessao).toHaveAttribute("open", "");
  await expect(page.locator('dialog[aria-label="Plano de Cor sintética"]')).toHaveAttribute(
    "inert",
    "",
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.activeElement?.closest("dialog")?.classList.contains("estudos-janela-sessao"),
      ),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(sessao).toBeHidden();
  await expect(plano).toBeVisible();
  await expect(abrirSessao).toBeFocused();
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho da semana");
  await abrirSessao.click();
  await page.evaluate(() => history.back());
  await expect(sessao).toBeHidden();
  await expect(plano).toBeVisible();
  await expect(abrirSessao).toBeFocused();
  await expect(linha.getByLabel("Observação")).toHaveValue("Rascunho da semana");
  await abrirSessao.click();
  await expect(sessao).toContainText("Curso do plano sintético");
  expect((await sessao.boundingBox())?.width).toBeLessThanOrEqual(320);
});

test("protege a anotação da sessão nas saídas", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Ver sessão" }).click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await sessao.getByRole("button", { name: "Ajustar registro" }).click();
  await sessao.getByLabel("Observação").fill("Anotação sintética");
  await sessao.getByLabel("Dia", { exact: true }).fill(dia);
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
  await page.keyboard.press("Escape");
  await expect(sessao.getByRole("button", { name: "Continuar editando" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sessao.getByRole("button", { name: "Continuar editando" })).toBeFocused();
  await sessao.getByRole("button", { name: "Continuar editando" }).click();
  await expect(sessao.getByLabel("Observação")).toBeFocused();
  const avisosDeSaida = ouvirAvisosDeSaida(page);
  await page.evaluate(() => window.location.assign("/tarefas"));
  await expect.poll(() => avisosDeSaida).toEqual(["beforeunload"]);
  await expect(sessao.getByLabel("Observação")).toHaveValue("Anotação sintética");
});

test("não grava duas vezes ao cobrir a janela durante o envio", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await page.setViewportSize({ width: 320, height: 900 });
  const abrirSessao = linha.getByRole("button", { name: "Ver sessão" });
  await abrirSessao.click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await sessao.getByRole("button", { name: "Ajustar registro" }).click();
  await sessao.getByLabel("Observação").fill("Anotação sintética");
  await sessao.getByLabel("Dia", { exact: true }).fill(dia);
  const semana = linha.locator("xpath=../..");
  let registrosEnviados = 0;
  page.on("request", (pedido) => {
    if (
      pedido.url().includes("/api/v1/comandos") &&
      pedido.method() === "POST" &&
      pedido.postDataJSON()?.command === "registrarSessaoEstudo"
    )
      registrosEnviados++;
  });
  const enviada = page.waitForRequest(
    (pedido) =>
      pedido.url().includes("/api/v1/comandos") &&
      pedido.postDataJSON()?.command === "registrarSessaoEstudo",
  );
  const liberarEnvio = await app.segurarEnvio();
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
  await expect(
    sessao.getByRole("button", { name: "Concluir sessão", includeHidden: true }),
  ).toHaveCount(0);
  expect(registrosEnviados).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  await expect(sessao).toBeHidden();
  await expect(abrirSessao).toBeFocused();
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
});

test("corrige, desfaz e registra de novo pela janela", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Registrar depois" }).click();
  await linha.getByLabel("Dia", { exact: true }).fill(dia);
  await linha.getByLabel("Minutos").fill("30");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  const semana = linha.locator("xpath=../..");
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  const abrirSessao = linha.getByRole("button", { name: "Ver sessão" });
  await abrirSessao.click();
  const correcao = page.locator("dialog.estudos-janela-sessao");
  await correcao.getByRole("button", { name: "Corrigir registro" }).click();
  await correcao.getByLabel("Minutos").fill("15");
  await correcao.getByRole("button", { name: "Salvar correção" }).click();
  await expect(correcao).toBeHidden();
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  await abrirSessao.click();
  const desfazer = page.locator("dialog.estudos-janela-sessao");
  await expect(desfazer.getByRole("button", { name: "Registrar outra sessão" })).toBeVisible();
  await desfazer.getByRole("button", { name: "Desfazer registro" }).click();
  await expect(desfazer.getByRole("button", { name: "Desfazer registro" })).toHaveCount(0);
  await expect(desfazer.getByRole("button", { name: "Corrigir registro" })).toHaveCount(0);
  await desfazer.getByRole("button", { name: "Ajustar registro" }).click();
  await desfazer.getByLabel("Dia", { exact: true }).fill(dia);
  await desfazer.getByRole("button", { name: "Concluir sessão" }).click();
  await expect(desfazer).toBeHidden();
  await linha.getByRole("button", { name: "Desfazer registro" }).click();
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
});

test("preserva o formulário ao pausar e encerrar a sessão", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  const dia = await linha.getAttribute("data-dia");
  if (!dia) throw new Error("Sessão sem dia.");
  await linha.getByRole("button", { name: "Iniciar sessão" }).click();
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  await linha.getByLabel("Observação").fill("Encerramento em andamento");
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Encerramento em andamento");
  await linha.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(linha.getByRole("alert")).toContainText("Descartar as alterações?");
  await linha.getByRole("button", { name: "Continuar editando" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Encerramento em andamento");
  await linha.getByRole("button", { name: "Pausar", exact: true }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Encerramento em andamento");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByLabel("Observação")).toBeHidden();
  await expect(linha.getByText(/mudou em outro aparelho/)).toHaveCount(0);
});

/** O contador tem de refletir o salto para que a prova não corra à frente da tela. */
async function prepararRelogioIncorreto(page: Page, app: Casca, abrirAntes = false) {
  await fixarHoraDasConsultas(page.context());
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  await linha.getByRole("button", { name: "Iniciar sessão" }).click();
  await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
  const agora = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date(agora + 12_000));
  await expect(linha.getByText(/Tempo decorrido: 00:00:(?:0[8-9]|1[0-9]|2[0-9])/)).toBeVisible();
  if (abrirAntes) await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  await page.clock.setFixedTime(new Date(agora - 86_400_000));
  await expect(linha.getByText("Tempo decorrido: 00:00:00")).toBeVisible();
  return { plano, linha };
}

test("preserva o formulário quando o relógio está incorreto", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  const { plano, linha } = await prepararRelogioIncorreto(page, app);
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  await expect(linha.getByRole("alert")).toContainText("Confira o relógio");
  await linha.getByLabel("Observação").fill("Texto com relógio incorreto");
  await page.keyboard.press("Escape");
  await expect(
    plano.getByRole("alert").filter({ hasText: "Descartar as alterações?" }),
  ).toBeVisible();
  await plano.getByRole("button", { name: "Continuar editando" }).click();
  await expect(linha.getByLabel("Observação")).toHaveValue("Texto com relógio incorreto");
});

test("não grava zero quando o relógio está incorreto sem correção explícita", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  const { linha } = await prepararRelogioIncorreto(page, app);
  await linha.getByRole("button", { name: "Pausar", exact: true }).click();
  await expect(linha.getByRole("alert")).toContainText("Confira o relógio");
  await linha.getByRole("button", { name: "Encerrar", exact: true }).click();
  await expect(linha.getByRole("alert")).toContainText("Confira o relógio");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Confira o relógio");
  const ler = async () => {
    const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
      headers: app.cabecalhos(),
    });
    expect(resposta.ok()).toBe(true);
    return (await resposta.json()).data.items.map((item: { state: string }) =>
      JSON.parse(item.state),
    );
  };
  expect(await ler()).toMatchObject([{ status: "andando", minutes: null }]);
  await linha.getByLabel("Minutos").fill("-1");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Confira os minutos");
  expect(await ler()).toMatchObject([{ status: "andando", minutes: null }]);
  await linha.getByLabel("Minutos").fill("17");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByLabel("Observação")).toBeHidden();
  expect(await ler()).toMatchObject([{ status: "concluida", minutes: 17, note: "" }]);
});

test("não salva a duração automática se o relógio recua com o formulário aberto", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  const { linha } = await prepararRelogioIncorreto(page, app, true);
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Confira o relógio");
  const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const itens = (await resposta.json()).data.items as { state: string }[];
  expect(itens.map(({ state }) => JSON.parse(state))).toMatchObject([
    { status: "andando", minutes: null },
  ]);
  await linha.getByLabel("Minutos").fill("17");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByLabel("Minutos")).toBeHidden();
});

test("a janela mostra os minutos que vai gravar", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  await fixarHoraDasConsultas(page.context());
  await prepararPlano(page, app);
  const plano = page.getByRole("dialog", { name: "Plano de Cor sintética" });
  const linha = plano.locator("li[data-dia]").first();
  await linha.getByRole("button", { name: "Iniciar sessão" }).click();
  await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
  const agora = await page.evaluate(() => Date.now());
  await linha.getByRole("button", { name: "Ver sessão" }).click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await sessao.getByRole("button", { name: "Ajustar registro" }).click();
  await expect(sessao.getByLabel("Minutos")).toHaveValue("1");
  // A janela fica aberta: o campo acompanha o relógio, e o que se grava é o que está nele.
  await page.clock.setFixedTime(new Date(agora + 5 * 60_000));
  await expect(sessao.getByLabel("Minutos")).toHaveValue("6");
  await sessao.getByRole("button", { name: "Concluir sessão" }).click();
  await expect(sessao).toBeHidden();
  const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
    headers: app.cabecalhos(),
  });
  const itens = (await resposta.json()).data.items as { state: string }[];
  expect(itens.map(({ state }) => JSON.parse(state))).toMatchObject([
    { status: "concluida", minutes: 6 },
  ]);
});

test("a janela exige correção explícita com o relógio incorreto", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova usa o serviço web.");
  const { linha } = await prepararRelogioIncorreto(page, app);
  await linha.getByRole("button", { name: "Ver sessão" }).click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await expect(sessao.getByRole("alert")).toContainText("Confira o relógio");
  await sessao.getByRole("button", { name: "Concluir sessão" }).click();
  await expect(sessao.getByRole("alert")).toContainText("Confira o relógio");
  const resposta = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const itens = (await resposta.json()).data.items as { state: string }[];
  expect(itens.map(({ state }) => JSON.parse(state))).toMatchObject([
    { status: "andando", minutes: null },
  ]);
  await sessao.getByLabel("Minutos").fill("17");
  await sessao.getByRole("button", { name: "Concluir sessão" }).click();
  await expect(sessao).toBeHidden();
  const depois = await page.request.get("/api/v1/consultas/sessoesDeEstudo", {
    headers: app.cabecalhos(),
  });
  expect(depois.ok()).toBe(true);
  const salvos = (await depois.json()).data.items as { state: string }[];
  expect(salvos.map(({ state }) => JSON.parse(state))).toMatchObject([
    { status: "concluida", minutes: 17 },
  ]);
});

test("registra no dia atual mesmo quando a sessão planejada é de outra semana", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
  await fixarHoraDasConsultas(page.context());
  await prepararPlano(page, app);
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
  await prepararPlano(page, app);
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
  await prepararPlano(page, app);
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
  await prepararPlano(page, app);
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

/** Cada prova de concorrência recebe uma sessão independente, criada pela interface. */
async function prepararConflito(
  page: Page,
  app: Casca,
  situacao: "andando" | "concluida" | "pausada" | "desfeita",
) {
  await prepararPlano(page, app);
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
  if (situacao === "andando" || situacao === "pausada") {
    await linha.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(linha.getByRole("button", { name: "Encerrar", exact: true })).toBeVisible();
  } else {
    await linha.getByRole("button", { name: "Registrar depois" }).click();
    await linha.getByLabel("Dia", { exact: true }).fill(dia);
    if (situacao === "desfeita") {
      await linha.getByLabel("Minutos").fill("25");
      await linha.getByLabel("Observação").fill("Registro do outro aparelho");
    }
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
  return { linha, anterior, ler };
}

/** A alteração concorrente é uma operação real e a tela precisa receber a nova leitura. */
async function alterarEmOutroAparelho(
  page: Page,
  app: Casca,
  anterior: { id: string; version: number; state: string },
  command: string,
  remoto: object,
) {
  const alteracao = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      created_at: new Date().toISOString(),
      operation_id: crypto.randomUUID(),
      entity_id: anterior.id,
      command,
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
}

for (const situacao of ["andando", "concluida"] as const) {
  test(`preserva o rascunho quando outro aparelho muda a sessão ${situacao}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "A prova usa o serviço web.");
    const { linha, anterior, ler } = await prepararConflito(page, app, situacao);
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
    await alterarEmOutroAparelho(
      page,
      app,
      anterior,
      situacao === "andando" ? "encerrarSessaoEstudo" : "corrigirSessaoEstudo",
      remoto,
    );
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
    const { linha, anterior, ler } = await prepararConflito(page, app, situacao);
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
    await alterarEmOutroAparelho(
      page,
      app,
      anterior,
      situacao === "andando" ? "encerrarSessaoEstudo" : "corrigirSessaoEstudo",
      remoto,
    );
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
    const { linha, anterior, ler } = await prepararConflito(page, app, situacao);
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
    await alterarEmOutroAparelho(
      page,
      app,
      anterior,
      situacao === "pausada" ? "pausarSessaoEstudo" : "desfazerSessaoEstudo",
      remoto,
    );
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

/** Prepara as duas tarefas e o projeto para provas independentes do detalhe e do quadro. */
async function prepararTarefasDeEstudo(page: Page, app: Casca) {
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
  return { projeto, nomeProjeto, cursoSem, materia, sessaoSem };
}

test("o detalhe sem projeto protege o rascunho", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova controla as respostas do serviço web.");
  await prepararTarefasDeEstudo(page, app);
  await page.getByRole("button", { name: "Sessão sem projeto", exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.locator(".sessao-de-estudo")).toBeVisible();
  await expect(detalhe.getByText("Carregando projeto…")).toHaveCount(0);
  await expect(detalhe.locator("footer").getByRole("button", { name: "Ver projeto" })).toHaveCount(
    0,
  );
  await detalhe.getByRole("button", { name: "Registrar depois" }).click();
  await detalhe.getByLabel("Observação").fill("Rascunho no detalhe");
  for (const sair of [
    () => page.keyboard.press("Escape"),
    () => detalhe.locator("footer").getByRole("button", { name: "Cancelar" }).click(),
    () => detalhe.getByRole("button", { name: "Fechar" }).click(),
  ]) {
    await sair();
    await expect(detalhe.getByRole("alert")).toContainText("Descartar as alterações?");
    await detalhe.getByRole("button", { name: "Continuar editando" }).click();
    await expect(detalhe.getByLabel("Observação")).toHaveValue("Rascunho no detalhe");
  }
  await detalhe.locator("footer").getByRole("button", { name: "Cancelar" }).click();
  await detalhe.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(detalhe).toBeHidden();
});

test("a ação da tarefa protege o rascunho nas saídas", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova controla as respostas do serviço web.");
  await prepararTarefasDeEstudo(page, app);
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
});

test("a ação da tarefa conserva o texto ao pausar", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova controla as respostas do serviço web.");
  const { cursoSem, materia, sessaoSem } = await prepararTarefasDeEstudo(page, app);
  await page.getByRole("button", { name: "Quadro", exact: true }).click();
  const alca = page.getByRole("button", { name: "Mover Sessão sem projeto" });
  const acao = page.getByRole("dialog", { name: "Sessão de estudo" });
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
});

test("a tarefa abre o projeto do curso", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova controla as respostas do serviço web.");
  const { projeto, nomeProjeto } = await prepararTarefasDeEstudo(page, app);
  await page.getByRole("button", { name: "Sessão com projeto", exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  // O quadro 22-2575: o nome do projeto ao lado de Estudos.
  await expect(detalhe.getByText(`Estudos · ${nomeProjeto}`)).toBeVisible();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Estudos", exact: true }).click();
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

test("retém o texto ao voltar, recusar o envio e alternar entre o curso e a lista", async ({
  page,
  app,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Estudos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Você ainda não criou um curso." })).toBeVisible();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const janela = page.getByRole("dialog", { name: "Novo curso" });
  await janela.getByLabel("Criar caderno").uncheck();
  const nome = janela.getByLabel("Nome do curso");
  await nome.fill("Curso de ilustração");
  await page.evaluate(() => history.back());
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(nome).toBeFocused();
  await expect(nome).toHaveValue("Curso de ilustração");
  const criar = janela.getByRole("button", { name: "Criar", exact: true });
  const liberar = await app.segurarEnvio();
  await criar.click();
  try {
    await expect(janela.getByRole("status")).toHaveText("Salvando…");
    await page.keyboard.press("Escape");
    await expect(nome).toHaveValue("Curso de ilustração");
  } finally {
    await liberar("recusada");
  }
  await expect(janela.getByRole("alert")).toBeVisible();
  await expect(nome).toHaveValue("Curso de ilustração");
  await criar.click();
  const titulo = page.getByRole("heading", { name: "Curso de ilustração", level: 1 });
  await expect(titulo).toBeVisible();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Desenho");
  await page.keyboard.press("Escape");
  await materia.getByRole("button", { name: "Continuar editando" }).click();
  await expect(materia.getByLabel("Nome da matéria")).toHaveValue("Desenho");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Desenho" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await page.evaluate(() => history.back());
  await aulas.getByRole("button", { name: "Continuar editando" }).click();
  await expect(aulas.getByLabel("Quantidade")).toHaveValue("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await expect(aulas).toBeHidden();
  await page.getByRole("button", { name: "Estudos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Estudos", level: 1 })).toBeFocused();
  await page.getByRole("button", { name: "Continuar aula" }).press("Enter");
  await expect(titulo).toBeFocused();
  await page.getByRole("button", { name: "Concluir aula", exact: true }).press("Enter");
  await expect(page.locator(".estudos-destaque h2")).toHaveText("Aula 2");
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.locator(".estudos-destaque h2")).toHaveText("Aula 1");
});

test("a falta de acesso aos cursos permite tentar de novo", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A prova controla a resposta do serviço.");
  await app.abrir();
  const espera = Promise.withResolvers<void>();
  const caminho = "**/api/v1/consultas/cursos**";
  await page.route(caminho, async (rota) => {
    await espera.promise;
    await rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    });
  });
  await page.goto("/estudos", { waitUntil: "domcontentloaded" });
  try {
    await expect(page.getByText("Carregando cursos…")).toBeVisible();
  } finally {
    espera.resolve();
  }
  const aviso = page
    .getByRole("alert")
    .filter({ hasText: "Você não tem permissão para ver os cursos." });
  await expect(aviso).toBeVisible();
  await page.unroute(caminho);
  await aviso.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(page.getByRole("heading", { name: "Você ainda não criou um curso." })).toBeVisible();
});

test("mostra a próxima aula em Estudos e no curso sem rolagem horizontal", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  const cursos = [
    {
      name: "Desenho de observação",
      materia: "Volume",
      icon: "palette",
      completas: 3,
      aulas: [
        "Contorno",
        "Proporção",
        "Textura",
        "Luz e sombra",
        "Formas",
        "Profundidade",
        "Composição",
        "Ensaio final",
      ],
    },
    {
      name: "História da arte",
      materia: "Pintura",
      icon: "book",
      completas: 1,
      aulas: ["Cores", "Retrato", "Paisagem"],
    },
    {
      name: "Tipografia",
      materia: "Letras",
      icon: "type",
      completas: 0,
      aulas: ["Traço", "Composição"],
    },
  ].map(({ name, materia, icon, completas, aulas }) => ({
    id: crypto.randomUUID(),
    version: 1,
    deleted: false,
    state: JSON.stringify({
      name,
      project_id: null,
      notebook_id: null,
      subjects: [
        {
          id: crypto.randomUUID(),
          name: materia,
          icon,
          status: completas ? "em_andamento" : "a_comecar",
          subject:
            "Desenhe o mesmo objeto perto de uma janela em dois horários diferentes. Marque os limites da sombra antes de preencher as áreas escuras.",
          exam_name: null,
          exam_on: null,
          lessons: aulas.map((nome, indice) => ({
            id: crypto.randomUUID(),
            name: nome,
            minutes: 30,
            completed: indice < completas,
          })),
        },
      ],
    }),
  }));
  if (casca === "next") {
    await page.route("**/api/v1/consultas/cursos**", (rota) =>
      rota.fulfill({ json: { data: { items: cursos } } }),
    );
  } else {
    // A casca em memória lê a conta sintética da aba ao abrir a página.
    await page.evaluate((itens) => {
      const conta = sessionStorage.getItem("roteiro");
      if (!conta) throw new Error("A conta de teste não foi criada.");
      sessionStorage.setItem("roteiro", JSON.stringify({ ...JSON.parse(conta), cursos: itens }));
    }, cursos);
  }
  await page.goto("/estudos");
  await expect(page.getByRole("heading", { name: "Meus cursos" })).toBeVisible();
  for (const tela of ["Estudos", "Curso"]) {
    if (tela === "Curso") {
      await page.getByRole("button", { name: "Continuar aula" }).click();
      await expect(
        page.getByRole("heading", { name: "Desenho de observação", level: 1 }),
      ).toBeVisible();
    }
    await expect(page.locator(".estudos-destaque h2")).toHaveText("Luz e sombra");
    await expect(
      page
        .getByRole("region", { name: "Aulas e revisões" })
        .getByText("Luz e sombra", { exact: true }),
    ).toBeVisible();
    for (const tema of ["claro", "grafite"] as const) {
      await page.emulateMedia({
        reducedMotion: "reduce",
        colorScheme: tema === "claro" ? "light" : "dark",
      });
      await page.evaluate(
        (escolha) => document.documentElement.setAttribute("data-mc-theme", escolha),
        tema,
      );
      for (const largura of [1440, 390]) {
        await page.setViewportSize({ width: largura, height: 900 });
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            [...document.querySelectorAll<HTMLImageElement>(".estudos-gravura img")].map((img) =>
              img.decode(),
            ),
          );
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          largura,
        );
        await capturarParaAprovacao(
          page,
          { ticket: "MS-14", titulo: tela, tela, estado: "normal", tema, largura },
          {
            diretorio: fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url)),
            fullPage: true,
          },
        );
      }
    }
  }
});
