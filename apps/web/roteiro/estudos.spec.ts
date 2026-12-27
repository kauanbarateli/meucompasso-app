import { expect, test } from "./casca.ts";

test("cria curso, matérias e aulas e mostra a base por aulas", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Estudos", exact: true }).click();
  await page.getByRole("button", { name: "Novo curso" }).click();
  const proposta = page.getByRole("dialog", { name: "Novo curso" });
  await proposta.getByLabel("Nome do curso").fill("Curso sintético");
  await proposta.getByLabel("Criar caderno").uncheck();
  await proposta.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Nova matéria" }).click();
  const materia = page.getByRole("dialog", { name: "Nova matéria" });
  await materia.getByLabel("Nome da matéria").fill("Tipografia sintética");
  await materia.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Adicionar aulas a Tipografia sintética" }).click();
  const aulas = page.getByRole("dialog", { name: "Adicionar aulas" });
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("0 de 2 aulas").first()).toBeVisible();
  await page.getByRole("checkbox", { name: "Concluir Aula 1" }).check();
  await expect(page.getByText("1 de 2 aulas").first()).toBeVisible();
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
  test.skip(casca !== "next", "A prévia é calculada no serviço.");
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
  await linha.getByLabel("Minutos").fill("241");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(linha.getByRole("alert")).toContainText("Mais de quatro horas");
  await linha.getByLabel("Minutos").fill("30");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  const semana = linha.locator("xpath=../..");
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  await linha.getByRole("button", { name: "Corrigir registro" }).click();
  await linha.getByLabel("Minutos").fill("15");
  await linha.getByRole("button", { name: "Salvar registro" }).click();
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  await linha.getByRole("button", { name: "Desfazer registro" }).click();
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const abrirSessao = linha.getByRole("button", { name: "Ver sessão" });
  await abrirSessao.click();
  const sessao = page.locator("dialog.estudos-janela-sessao");
  await expect(sessao).toBeVisible();
  await expect(page.locator("dialog[open]:not([inert])")).toHaveCount(1);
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
  await abrirSessao.click();
  await expect(sessao).toContainText("Curso do plano sintético");
  expect((await sessao.boundingBox())?.width).toBeLessThanOrEqual(320);
  await sessao.getByRole("button", { name: "Ajustar registro" }).click();
  await sessao.getByLabel("Observação").fill("Anotação sintética");
  await page.evaluate(() => {
    const w = window as unknown as { sonda: string[] };
    w.sonda = [];
    const nome = (e: Event) => ((e.target as Element)?.className ?? "").toString().split(" ").pop()?.slice(0, 14) || (e.target as Element)?.tagName;
    for (const t of ["keydown", "cancel", "close", "popstate"])
      window.addEventListener(t, (e) => { w.sonda.push(`${t}:${nome(e)}:c${Number(e.cancelable)}`); setTimeout(() => w.sonda.push(`${t}>p${Number(e.defaultPrevented)}`)); }, true);
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  const sonda = await page.evaluate(() => {
    const d = document.querySelector("dialog.estudos-janela-sessao") as HTMLDialogElement | null;
    return [
      ...(window as unknown as { sonda: string[] }).sonda,
      `aberta=${d?.open}`, `obs=${(d?.querySelector("textarea") as HTMLTextAreaElement | null)?.value}`,
      `alertas=${[...(d?.querySelectorAll("[role=alert]") ?? [])].map((a) => a.textContent?.slice(0, 40)).join("/")}`,
      `foco=${document.activeElement?.tagName}`, `dialogos=${[...document.querySelectorAll("dialog[open]")].length}`,
    ].join(" ");
  });
  expect(sonda).toBe("SONDA");
  await expect(sessao.getByRole("alert")).toContainText("Descartar as alterações?");
  await sessao.getByRole("button", { name: "Continuar editando" }).click();
  await expect(sessao.getByLabel("Observação")).toHaveValue("Anotação sintética");
  await sessao.getByRole("button", { name: "Concluir sessão" }).click();
  await expect(sessao).toBeHidden();
  await expect(abrirSessao).toBeFocused();
  await expect(semana).toContainText(/1 de \d+ dias · 30 min estudados/);
  await abrirSessao.click();
  const correcao = page.locator("dialog.estudos-janela-sessao");
  await correcao.getByRole("button", { name: "Corrigir registro" }).click();
  await correcao.getByLabel("Minutos").fill("15");
  await correcao.getByRole("button", { name: "Salvar correção" }).click();
  await expect(correcao).toBeHidden();
  await expect(semana).toContainText(/1 de \d+ dias · 15 min estudados/);
  await abrirSessao.click();
  const desfazer = page.locator("dialog.estudos-janela-sessao");
  await desfazer.getByRole("button", { name: "Desfazer registro" }).click();
  await desfazer.getByRole("button", { name: "Cancelar" }).click();
  await expect(semana).toContainText(/0 de \d+ dias · 0 min estudados/);
});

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
  await detalhe.getByRole("button", { name: "Voltar" }).click();
  await expect(detalhe).toBeHidden();
  await page.getByRole("button", { name: "Sessão com projeto", exact: true }).click();
  detalhe = page.getByRole("dialog", { name: "Tarefa de Estudos" });
  await detalhe.locator("footer").getByRole("button", { name: "Ver projeto" }).click();
  await expect(detalhe).toBeHidden();
  await expect(page).toHaveURL(`/projetos?projeto=${projeto}`);
  await expect(page.getByRole("heading", { name: nomeProjeto, exact: true })).toBeVisible();
});
