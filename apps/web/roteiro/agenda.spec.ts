import { respostaDetalheDoEvento } from "@app/agenda/contrato";
import type { Page } from "@playwright/test";
import { esperarBotoesLivres } from "./botoes-livres.ts";
import { capturarParaAprovacao, capturarVariantes } from "./capturas.ts";
import { type Casca, expect, test } from "./casca.ts";
import { COMANDOS, envios } from "./envios.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

test("cria um evento pelo teclado, move o horário e reconhece sua categoria sem cor", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const slot = page.getByRole("button", { name: /Criar evento às 08:00/ }).first();
  await slot.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: /Criar evento às 08:30/ }).first()).toBeFocused();
  await page.keyboard.press("Enter");
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  await expect(janela.getByLabel("Título", { exact: true })).toBeVisible();
  await expect(janela.getByLabel("Horário", { exact: true })).toBeVisible();
  const tituloCaixa = await janela.getByLabel("Título", { exact: true }).boundingBox();
  const horarioCaixa = await janela.getByLabel("Horário", { exact: true }).boundingBox();
  const dataCaixa = await janela.getByLabel("Data", { exact: true }).boundingBox();
  if (!tituloCaixa || !horarioCaixa || !dataCaixa) throw new Error("Campos sem caixa visível.");
  expect(tituloCaixa.y).toBeLessThan(horarioCaixa.y);
  expect(horarioCaixa.y).toBeLessThan(dataCaixa.y);
  expect(Math.abs(tituloCaixa.width - horarioCaixa.width)).toBeLessThanOrEqual(1);
  const mais = janela.getByRole("button", { name: "Mais opções" });
  await expect(mais).toHaveAttribute("aria-expanded", "false");
  await expect(janela.getByLabel("Categoria", { exact: true })).toBeHidden();
  await janela.getByLabel("Título", { exact: true }).fill("Evento de estudo sintético");
  await mais.focus();
  await page.keyboard.press("Enter");
  await expect(mais).toHaveAttribute("aria-expanded", "true");
  await janela.getByLabel("Categoria", { exact: true }).selectOption("study");
  await janela.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(janela).toBeHidden();

  const evento = page.getByRole("button", { name: /Evento de estudo sintético.*Estudos/ });
  await evento.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  const mover = page.getByRole("dialog", { name: "Mover evento" });
  await expect(mover.getByLabel("Horário", { exact: true })).toHaveValue("08:45");
  await mover.getByRole("button", { name: "Mover compromisso" }).click();
  await expect(mover).toBeHidden();
  await expect(evento).toHaveAccessibleName(/08:45.*Estudos/);
});

test("abre as opções quando a criação recebe erro", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Novo evento", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  const mais = janela.getByRole("button", { name: "Mais opções" });
  await expect(mais).toHaveAttribute("aria-expanded", "false");
  await janela.getByLabel("Título", { exact: true }).fill("Evento com resposta perdida");
  await app.perderProximaResposta();
  await janela.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await expect(mais).toHaveAttribute("aria-expanded", "true");
  await expect(janela.getByLabel("Categoria", { exact: true })).toBeVisible();
});

test("a janela de edição pede confirmação para descartar e a releitura falha conserva o rascunho", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Evento que fica visível");
  await nova.getByLabel("Horário", { exact: true }).fill("11:00");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await page.getByRole("button", { name: /Evento que fica visível/ }).click();
  const edicao = page.getByRole("dialog", { name: "Editar evento" });
  const titulo = edicao.getByLabel("Título", { exact: true });
  await titulo.fill("Rascunho que fica");
  if (casca === "next") {
    await page.route("**/api/v1/consultas/semanaDaAgenda*", (rota) => rota.abort());
  } else {
    await page.evaluate(() => {
      window.memoria.derrubarConsultas = true;
    });
  }
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Não foi possível atualizar a semana.")).toBeVisible();
  await expect(edicao).toBeVisible();
  await expect(titulo).toHaveValue("Rascunho que fica");
  await page.keyboard.press("Escape");
  await expect(edicao.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await edicao.getByRole("button", { name: "Continuar editando" }).click();
  await expect(titulo).toHaveValue("Rascunho que fica");
});

test("mostra o horário ocupado sem abertura de detalhe nem título de tarefa", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "a projeção sem Tarefas é entregue pelo serviço");
  await app.abrir();
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    const primeiroDia = corpo.data.starts_on;
    corpo.data.occurrences.push({
      busy: true,
      starts_at: `${primeiroDia}T12:00:00.000Z`,
      ends_at: `${primeiroDia}T12:30:00.000Z`,
    });
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Grade semanal" }).getByText("Ocupado"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Ocupado/ })).toHaveCount(0);
});

test("navega nas semanas, mostra colisão e descrição, e registra os dois temas", async ({
  page,
  app,
  casca,
}) => {
  const grade = page.getByRole("region", { name: "Grade semanal" });
  await app.abrir("America/Sao_Paulo");
  expect(await page.evaluate(() => navigator.language)).toBe("pt-BR");
  expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(
    "America/Sao_Paulo",
  );
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(grade).toBeVisible();
  const semana = new URL(page.url()).searchParams.get("semana");
  expect(semana).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await page.getByRole("button", { name: "Próxima semana" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("semana")).not.toBe(semana);
  await expect(grade).toBeVisible();
  await page.goBack();
  await expect.poll(() => new URL(page.url()).searchParams.get("semana")).toBe(semana);
  await expect(grade).toBeVisible();

  async function capturar(nome: string) {
    if (process.env.CAPTURAS !== "1" || casca !== "next") return;
    const anterior = page.viewportSize();
    const larguras = nome.startsWith("dia-estreito-") ? [anterior?.width ?? 320] : [1440, 768, 320];
    for (const [tema, colorScheme] of [
      ["claro", "light"],
      ["grafite", "dark"],
    ] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const largura of larguras) {
        await page.setViewportSize({ width: largura, height: 900 });
        await capturarParaAprovacao(page, {
          ticket: "MC11-01",
          titulo: "Agenda",
          tela: "agenda",
          estado: nome.replace(/-\d+$/, ""),
          tema,
          largura,
        });
      }
    }
    if (anterior) await page.setViewportSize(anterior);
  }

  await expect(page.getByText("Nenhum compromisso nesta semana.")).toBeVisible();
  // MS-34: o espaço que antes era só da grade agora inclui a coluna de calendários.
  const lateral = await page.getByRole("complementary", { name: "Calendários" }).boundingBox();
  const caixaDaGrade = await grade.boundingBox();
  if (!lateral || !caixaDaGrade) throw new Error("Calendários ou grade sem dimensões.");
  const margem = 32;
  const recuo = 16 + 1; // preenchimento e borda do painel
  const inicio = 96 + margem;
  const coluna = 278;
  const espaco = 16;
  const largura = 1440 - inicio - margem - coluna - espaco - 2 * recuo;
  expect(Math.abs(lateral.x - inicio)).toBeLessThanOrEqual(1);
  expect(Math.abs(lateral.width - coluna)).toBeLessThanOrEqual(1);
  expect(Math.abs(caixaDaGrade.x - (inicio + coluna + espaco + recuo))).toBeLessThanOrEqual(1);
  expect(Math.abs(caixaDaGrade.width - largura)).toBeLessThanOrEqual(1);
  expect(lateral.x + lateral.width).toBeLessThanOrEqual(caixaDaGrade.x);
  const novoEvento = await page
    .getByRole("button", { name: "Novo evento", exact: true })
    .boundingBox();
  expect(novoEvento?.width).toBe(142);
  await capturar("semana-vazia");
  const compromissos = [
    { titulo: "Planejamento", hora: "09:00", categoria: "meetings" },
    { titulo: "Revisar orçamento", hora: "09:00", categoria: "work" },
    { titulo: "Oficina tipográfica", hora: "11:00", categoria: "study" },
    { titulo: "Caminhada", hora: "13:00", categoria: "personal" },
  ] as const;
  for (const { titulo, hora, categoria } of compromissos) {
    await page
      .getByRole("button", { name: /Criar evento às 08:00/ })
      .first()
      .click();
    const janela = page.getByRole("dialog", { name: "Novo evento" });
    await janela.getByLabel("Título", { exact: true }).fill(titulo);
    await janela.getByLabel("Horário", { exact: true }).fill(hora);
    await janela.getByRole("button", { name: "Mais opções" }).click();
    await janela.getByLabel("Duração", { exact: true }).selectOption("90");
    await janela.getByLabel("Categoria", { exact: true }).selectOption(categoria);
    if (categoria === "study") {
      await janela.getByLabel("Descrição (opcional)").fill("Conteúdo sintético para o detalhe");
      await janela.getByLabel("Repetição", { exact: true }).selectOption("weekly");
      await janela.getByLabel("Quarta", { exact: true }).check();
    }
    await janela.getByRole("button", { name: "Salvar compromisso" }).click();
    await expect(janela).toBeHidden();
  }
  await expect(page.getByText("Compromisso salvo.", { exact: true })).toBeVisible();
  await capturar("aviso-de-sucesso");
  await page.reload();
  await expect(grade).toBeVisible();

  const reuniao = grade.getByRole("button", { name: /Planejamento.*Reuniões/ });
  const trabalho = grade.getByRole("button", { name: /Revisar orçamento.*Trabalho/ });
  await expect(reuniao).toBeVisible();
  await expect(trabalho).toBeVisible();
  const [a, b] = await Promise.all([reuniao.boundingBox(), trabalho.boundingBox()]);
  expect(a?.y).toBe(b?.y);
  expect(a?.width).toBeCloseTo(b?.width ?? 0);
  expect(a?.x).not.toBe(b?.x);
  for (const compromisso of [reuniao, trabalho]) {
    const hora = compromisso.getByText("09:00–10:30", { exact: true });
    await expect(hora).toBeVisible();
    expect(await hora.evaluate((linha) => linha.scrollWidth <= linha.clientWidth)).toBe(true);
  }
  const estudo = grade.getByRole("button", { name: /Oficina tipográfica.*com descrição/ }).first();
  await expect(estudo).toBeVisible();
  await expect(page.getByText("Conteúdo sintético para o detalhe")).toHaveCount(0);
  await capturar("semana-com-compromissos");
  await estudo.click();
  const edicao = page.getByRole("dialog", { name: "Editar evento" });
  await expect(edicao.getByLabel("Descrição (opcional)")).toHaveValue(
    "Conteúdo sintético para o detalhe",
  );
  await expect(edicao.getByRole("button", { name: "Salvar compromisso" })).toBeInViewport({
    ratio: 1,
  });
  const campoTitulo = await edicao.getByLabel("Título", { exact: true }).boundingBox();
  expect(Math.abs((campoTitulo?.width ?? 0) - 428)).toBeLessThanOrEqual(1);
  await capturar("evento-repetido");
  await edicao.getByRole("button", { name: "Cancelar" }).click();
  await expect(edicao).toBeHidden();

  for (const largura of [768, 320]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await expect(grade).toBeHidden();
    const dias = page.getByRole("region", { name: "Compromissos por dia" });
    await expect(dias).toBeVisible();
    await expect(dias.getByRole("button", { name: /Planejamento/ })).toBeVisible();
    await expect(dias.getByRole("button", { name: /Oficina tipográfica/ })).toHaveCount(2);
    const calendarios = page.getByRole("button", { name: "Calendários" });
    await calendarios.click();
    const segunda = page.getByRole("button", { name: /^Segunda-feira/ });
    await segunda.click();
    await expect(segunda).toHaveAttribute("aria-pressed", "true");
    await calendarios.click();
    await expect(dias.getByRole("button", { name: /Planejamento/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      largura,
    );
    await capturar(`dia-estreito-${largura}`);
  }
});

test("move só uma ocorrência, avisa a perda ao aplicar a série e permite desfazer a exclusão", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page
    .getByRole("button", { name: /Criar evento às 08:00/ })
    .first()
    .click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Série sintética");
  await nova.getByRole("button", { name: "Mais opções" }).click();
  await nova.getByLabel("Repetição", { exact: true }).selectOption("daily");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  const serie = page.getByRole("button", { name: /^Série sintética/ });
  await expect(serie).toHaveCount(7);

  await serie.first().click();
  const edicao = page.getByRole("dialog", { name: "Editar evento" });
  await edicao.getByLabel("Horário", { exact: true }).fill("09:00");
  await edicao.getByRole("button", { name: "Salvar compromisso" }).click();
  const soEste = edicao.getByLabel("Só este", { exact: true });
  const todos = edicao.getByLabel("Todos", { exact: true });
  await soEste.check();
  await soEste.focus();
  await page.keyboard.press("ArrowRight");
  await expect(todos).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(soEste).toBeChecked();
  await edicao.getByRole("button", { name: "Confirmar alteração" }).click();
  await expect(edicao).toBeHidden();
  await expect(page.getByRole("button", { name: /^Série sintética, 09:00/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Série sintética, 08:00/ })).toHaveCount(6);

  await serie.first().click();
  await edicao.getByRole("button", { name: "Excluir", exact: true }).click();
  await edicao.getByLabel("Todos", { exact: true }).check();
  await expect(edicao.getByText(/1 exceção/)).toBeVisible();
  await edicao.getByRole("button", { name: "Excluir compromisso" }).click();
  await expect(edicao).toBeHidden();
  await expect(serie).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(serie).toHaveCount(7);
  await expect(page.getByRole("button", { name: /^Série sintética, 09:00/ })).toHaveCount(1);
});

test("reserva pela Agenda e move a reserva pelo detalhe", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa para reservar");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByRole("button", { name: "Mais opções" }).click();
  await nova.getByLabel("Tipo", { exact: true }).selectOption("reserva");
  await nova.getByLabel("Tarefa", { exact: true }).selectOption({ label: "Tarefa para reservar" });
  await nova.getByLabel("Horário", { exact: true }).fill("10:15");
  await nova.getByRole("button", { name: "Reservar horário" }).click();
  await expect(nova).toBeHidden();

  const evento = page.getByRole("button", { name: /^Tarefa para reservar.*Reserva de tempo/ });
  await expect(evento).toHaveAccessibleName(/10:15/);
  await evento.click();
  const edicao = page.getByRole("dialog", { name: "Editar reserva" });
  await edicao.getByLabel("Horário", { exact: true }).fill("11:15");
  await edicao.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(edicao).toBeHidden();
  await expect(evento).toHaveAccessibleName(/11:15/);
});

test("a abertura seguinte mantém o próprio horário e devolve o foco ao segundo horário", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const primeiro = page.getByRole("button", { name: /Criar evento às 08:00/ }).first();
  const segundo = page.getByRole("button", { name: /Criar evento às 09:00/ }).first();
  const segundaOrigem = await segundo.getAttribute("aria-label");
  await primeiro.click();
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  await janela.getByLabel("Título", { exact: true }).fill("Rascunho da primeira abertura");

  // A volta chama close(). A microtarefa abre B antes de o evento close de A chegar.
  await page.evaluate((rotulo) => {
    const abrir = [...document.querySelectorAll("button")].find(
      (botao) => botao.getAttribute("aria-label") === rotulo,
    );
    window.addEventListener("popstate", () => queueMicrotask(() => abrir?.click()), { once: true });
  }, segundaOrigem);
  await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
  // Sem proteção, o que foi escrito se perderia: a janela pergunta antes.
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela.getByLabel("Horário", { exact: true })).toHaveValue("09:00");
  await expect(janela.getByLabel("Título", { exact: true })).toHaveValue("");
  await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(janela).toBeHidden();
  await expect(segundo).toBeFocused();
});

test("reabre uma criação sem recibo, relê a semana e confirma o mesmo pedido após outra falha", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const abrir = page.getByRole("button", { name: "Novo evento", exact: true });
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  const titulo = nova.getByLabel("Título", { exact: true });
  const evento = page.getByRole("button", { name: /^Consulta sem recibo/ });
  const pedidos = envios(page);

  await abrir.click();
  await titulo.fill("Consulta sem recibo");
  await app.perderProximaResposta();
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova.getByText(/Ainda não chegou a confirmação/)).toBeVisible();
  await nova.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(nova).toBeHidden();
  await expect(evento).toBeVisible();

  await abrir.click();
  await expect(titulo).toHaveValue("Consulta sem recibo");
  if (casca === "next") {
    await page.route(
      COMANDOS,
      (rota) =>
        rota.fulfill({
          status: 503,
          json: {
            error: { code: "indisponivel", message: "Serviço temporariamente indisponível." },
          },
        }),
      { times: 1 },
    );
  } else {
    await page.evaluate(() => {
      window.memoria.proximaFalhaDeEnvio = "indisponivel";
    });
  }
  const confirmar = nova.getByRole("button", { name: "Enviar novamente" });
  await confirmar.click();
  await expect(nova.getByText(/Ainda não chegou a confirmação/)).toBeVisible();
  await confirmar.click();
  await expect(nova).toBeHidden();
  await expect(evento).toHaveCount(1);
  if (casca === "next") {
    expect(pedidos).toHaveLength(3);
    expect(pedidos[1]).toEqual(pedidos[0]);
    expect(pedidos[2]).toEqual(pedidos[0]);
  }
});

async function mudarHorarioNoServico(page: Page, app: Casca, id: string | undefined) {
  if (!id) throw new Error("Falta o identificador do evento sintético.");
  const resposta = await page.request.get(`/api/v1/consultas/detalheDoEvento?id=${id}`, {
    headers: app.cabecalhos(),
  });
  const { definition, version, exceptions_version } = respostaDetalheDoEvento.parse(
    (await resposta.json()).data,
  );
  const visto = { schedule: definition.schedule, recurrence: definition.recurrence };
  const outro = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "editarEvento",
      operation_id: crypto.randomUUID(),
      entity_id: id,
      observed_version: version,
      after: null,
      changes: {
        quando: { seen: visto, next: { ...visto, schedule: { ...visto.schedule, time: "15:00" } } },
        exceptions_version: { seen: exceptions_version, next: null },
      },
      created_at: new Date().toISOString(),
    },
  });
  expect((await outro.json()).receipt.result).toBe("applied");
}

test("após conflito, a semana relê o horário antes de a pessoa reabrir o compromisso", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A edição concorrente usa uma segunda chamada à API real.");
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const pedidos = envios(page);
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Consulta compartilhada");
  await nova.getByLabel("Horário", { exact: true }).fill("10:00");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await page.getByRole("button", { name: /^Consulta compartilhada, 10:00/ }).click();

  const editar = page.getByRole("dialog", { name: "Editar evento" });
  await editar.getByLabel("Horário", { exact: true }).fill("11:00");
  await mudarHorarioNoServico(page, app, pedidos[0]?.entity_id);

  const relida = page.waitForResponse(
    (resposta) => resposta.url().includes("/api/v1/consultas/semanaDaAgenda") && resposta.ok(),
  );
  await editar.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(editar.getByRole("alert")).toContainText("mudou em outro aparelho");
  const comparar = editar.getByRole("region", { name: "Comparar alterações" });
  await expect(comparar.locator("dd")).toHaveText([/10:00/, /15:00/, /11:00/]);
  await expect(editar.getByLabel("Horário", { exact: true })).toHaveValue("11:00");
  await esperarBotoesLivres(editar);
  await capturarVariantes(
    page,
    { ticket: "MC11-01", titulo: "Agenda", tela: "compromisso", estado: "conflito" },
    [1440, 768, 320],
  );
  await relida;
  await editar.getByRole("button", { name: "Fechar", exact: true }).click();
  await editar.getByRole("button", { name: "Descartar", exact: true }).click();
  await page.getByRole("button", { name: /^Consulta compartilhada, 15:00/ }).click();
  await expect(editar.getByLabel("Horário", { exact: true })).toHaveValue("15:00");
});

test("o foco permanece na Agenda ao mover de dia, pedir exclusão e excluir", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page
    .getByRole("button", { name: /Criar evento às 08:00/ })
    .nth(2)
    .click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Consulta para mover e excluir");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  const evento = page.getByRole("button", { name: /^Consulta para mover e excluir/ });
  await evento.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  const mover = page.getByRole("dialog", { name: "Mover evento" });
  await mover.getByRole("button", { name: "Mover compromisso" }).press("Enter");
  await expect(mover).toBeHidden();
  const novoEvento = page.getByRole("button", { name: "Novo evento", exact: true });
  await expect(novoEvento).toBeFocused();
  await expect(
    page
      .locator(".agenda-coluna-do-dia")
      .nth(3)
      .getByRole("button", {
        name: /^Consulta para mover e excluir/,
      }),
  ).toBeVisible();

  await evento.click();
  const editar = page.getByRole("dialog", { name: "Editar evento" });
  await editar.getByRole("button", { name: "Excluir", exact: true }).press("Enter");
  const excluir = editar.getByRole("button", { name: "Excluir compromisso" });
  await expect(excluir).toBeFocused();
  await excluir.press("Enter");
  await expect(evento).toHaveCount(0);
  await expect(novoEvento).toBeFocused();
});

test("indisponibilidade no primeiro envio conserva o pedido de criação já aplicado", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const pedidos = envios(page);
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Exame com serviço indisponível");

  if (casca === "next") {
    await page.route(
      COMANDOS,
      async (rota) => {
        const aplicado = await rota.fetch();
        expect((await aplicado.json()).receipt.result).toBe("applied");
        await rota.fulfill({
          status: 503,
          json: { error: { code: "indisponivel", message: "Serviço indisponível." } },
        });
      },
      { times: 1 },
    );
  } else {
    await page.evaluate(() => {
      window.memoria.proximaFalhaDeEnvio = "indisponivel";
    });
  }
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova.getByRole("alert")).toContainText("Ainda não chegou a confirmação");
  await nova.getByRole("button", { name: "Enviar novamente" }).click();
  await expect(nova).toBeHidden();
  await expect(page.getByRole("button", { name: /^Exame com serviço indisponível/ })).toHaveCount(
    1,
  );
  if (casca === "next") {
    expect(pedidos).toHaveLength(2);
    expect(pedidos[1]).toEqual(pedidos[0]);
  }
});

test("mover pela grade antiga preserva o horário do outro aparelho e mostra o horário novo", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O outro aparelho grava pela API real.");
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const pedidos = envios(page);
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Ronda compartilhada");
  await nova.getByLabel("Horário", { exact: true }).fill("10:00");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();

  const antigo = page.getByRole("button", { name: /^Ronda compartilhada, 10:00/ });
  await expect(antigo).toBeVisible();
  await mudarHorarioNoServico(page, app, pedidos[0]?.entity_id);
  await antigo.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  const mover = page.getByRole("dialog", { name: "Mover evento" });
  const horario = mover.getByLabel("Horário", { exact: true });
  await expect(horario).toHaveValue("10:15");
  await mover.getByRole("button", { name: "Mover compromisso" }).click();
  await expect(mover.getByRole("alert")).toContainText("O horário mudou");
  await expect(horario).toHaveValue("15:00");
  const comparar = mover.getByRole("region", { name: "Comparar alterações" });
  await expect(comparar.locator("dd")).toHaveText([/10:00/, /15:00/, /10:15/]);
  await mover.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Ronda compartilhada, 15:00/ })).toBeVisible();
  await expect(antigo).toHaveCount(0);
});

for (const acao of ["editar", "excluir"] as const) {
  test(`fechar após ${acao} sem recibo relê a Agenda`, async ({ page, app }) => {
    await app.abrir();
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: "Novo evento" }).click();
    const nova = page.getByRole("dialog", { name: "Novo evento" });
    await nova.getByLabel("Título", { exact: true }).fill("Consulta antes do envio");
    await nova.getByRole("button", { name: "Salvar compromisso" }).click();
    const antigo = page.getByRole("button", { name: /^Consulta antes do envio/ });
    await antigo.click();

    const editar = page.getByRole("dialog", { name: "Editar evento" });
    await app.perderProximaResposta();
    if (acao === "editar") {
      await editar.getByLabel("Título", { exact: true }).fill("Consulta atualizada");
      await editar.getByRole("button", { name: "Salvar compromisso" }).click();
    } else {
      await editar.getByRole("button", { name: "Excluir", exact: true }).click();
      await editar.getByRole("button", { name: "Excluir compromisso" }).click();
    }
    await expect(editar.getByRole("alert")).toContainText("Ainda não chegou a confirmação");
    await editar.getByRole("button", { name: "Fechar", exact: true }).click();
    if (acao === "editar")
      await editar.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(editar).toBeHidden();
    await expect(antigo).toHaveCount(0);
    if (acao === "editar")
      await expect(page.getByRole("button", { name: /^Consulta atualizada/ })).toBeVisible();
  });
}

test("preserva o movimento iniciado antes do evento de fechamento", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Evento com foco imediato");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  const evento = page.getByRole("button", { name: /^Evento com foco imediato/ });
  await expect(evento).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Novo evento" }).click();
  await page.evaluate(() => {
    const dialogo = document.querySelector<HTMLDialogElement>("dialog[open]");
    if (!dialogo) throw new Error("Falta a janela de criação.");
    const fechar = dialogo.close.bind(dialogo);
    dialogo.close = () => {
      fechar();
      const alvo = document.querySelector<HTMLButtonElement>(
        'button[aria-label^="Evento com foco imediato"]',
      );
      if (!alvo) throw new Error("Falta o evento criado.");
      alvo.focus();
      alvo.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    };
  });
  await nova.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(evento).toBeFocused();
  await expect(evento).toHaveAttribute("data-movendo", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(page.getByRole("dialog", { name: "Mover evento" })).toBeVisible();
});

test("a releitura durante movimento conserva o horário visto para detectar conflito", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O outro aparelho grava pela API real.");
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const pedidos = envios(page);
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Movimento concorrente");
  await nova.getByLabel("Horário", { exact: true }).fill("10:00");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  const antigo = page.getByRole("button", { name: /^Movimento concorrente, 10:00/ });
  await expect(antigo).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
  await antigo.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await mudarHorarioNoServico(page, app, pedidos[0]?.entity_id);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const atualizado = page.getByRole("button", { name: /^Movimento concorrente, 15:00/ });
  await expect(atualizado).toBeFocused();
  await expect(atualizado).toHaveAttribute("data-movendo", "true");
  await page.keyboard.press("Space");
  const mover = page.getByRole("dialog", { name: "Mover evento" });
  await expect(mover.getByLabel("Horário", { exact: true })).toHaveValue("10:15");
  await mover.getByRole("button", { name: "Mover compromisso" }).click();
  await expect(mover.getByRole("alert")).toContainText("O horário mudou");
  await expect(mover.getByLabel("Horário", { exact: true })).toHaveValue("15:00");
});

test("após conflito e falha ao reler o detalhe, Escape fecha a janela", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A falha de detalhe é simulada na API real.");
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const pedidos = envios(page);
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Conflito sem detalhe");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  const evento = page.getByRole("button", { name: /^Conflito sem detalhe/ });
  await expect(evento).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
  await mudarHorarioNoServico(page, app, pedidos[0]?.entity_id);
  await evento.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  const mover = page.getByRole("dialog", { name: "Mover evento" });
  await expect(mover.getByRole("button", { name: "Mover compromisso" })).toBeVisible();
  await mover.getByLabel("Horário", { exact: true }).fill("11:30");
  await page.route("**/api/v1/consultas/detalheDoEvento*", (rota) => rota.abort());
  await mover.getByRole("button", { name: "Mover compromisso" }).click();
  await expect(mover.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  await expect(mover.getByRole("region", { name: "Comparar alterações" })).toContainText("11:30");
  await page.keyboard.press("Escape");
  await expect(mover).toBeHidden();
});

test("desfazer reaproveita pedido após serviço indisponível que gravou", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A resposta indisponível é simulada na API real.");
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Evento para desfazer");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await page.getByRole("button", { name: /^Evento para desfazer/ }).click();
  const editar = page.getByRole("dialog", { name: "Editar evento" });
  await editar.getByRole("button", { name: "Excluir", exact: true }).click();
  await editar.getByRole("button", { name: "Excluir compromisso" }).click();
  await expect(editar).toBeHidden();
  await page.route(
    COMANDOS,
    async (rota) => {
      const aplicado = await rota.fetch();
      expect((await aplicado.json()).receipt.result).toBe("applied");
      await rota.fulfill({
        status: 503,
        json: { error: { code: "indisponivel", message: "Indisponível" } },
      });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByText("Compromisso restaurado.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Evento para desfazer/ })).toBeVisible();
});

test("avisa quando um compromisso antigo não pôde aparecer na semana", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A resposta de semana é simulada na API real.");
  await app.abrir();
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.data.unsupported_time_zone = true;
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "fuso incompatível" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Grade semanal" })).toBeVisible();
});

test("a leitura da semana não desloca o sino nem o botão de novo evento", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A resposta da semana é retida na casca web.");
  await page.setViewportSize({ width: 375, height: 900 });
  await app.abrir();
  let liberar = () => {};
  let pedidos = 0;
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/semanaDaAgenda**", async (rota) => {
    pedidos += 1;
    await espera;
    await rota.continue().catch(() => {});
  });
  try {
    await page.goto("/agenda", { waitUntil: "commit" });
    const sino = page.locator(".agenda-cabecalho .avisos-sino");
    const novo = page.getByRole("button", { name: "Novo evento", exact: true });
    await expect(sino).toBeVisible();
    await expect(novo).toBeDisabled();
    await expect.poll(() => pedidos).toBeGreaterThan(0);
    const antes = await Promise.all([sino.boundingBox(), novo.boundingBox()]);
    if (!antes[0] || !antes[1]) throw new Error("Falta a posição inicial dos controles.");
    liberar();
    await expect(novo).toBeEnabled();
    const depois = await Promise.all([sino.boundingBox(), novo.boundingBox()]);
    if (!depois[0] || !depois[1]) throw new Error("Falta a posição final dos controles.");
    for (let indice = 0; indice < antes.length; indice += 1) {
      const inicial = antes[indice];
      const final = depois[indice];
      if (!inicial || !final) throw new Error("Falta medir um controle.");
      expect(Math.abs(inicial.x - final.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(inicial.y - final.y)).toBeLessThanOrEqual(1);
    }
  } finally {
    liberar();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("o mês acompanha a criação, mudança de semana e exclusão pelo serviço", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "next", "o mês inteiro é uma consulta do serviço");
  await app.abrir("America/Sao_Paulo");
  await page.goto("/agenda?semana=2026-04-20");
  const botao = (name: string) => page.getByRole("button", { name, exact: true });
  const mes = page.getByRole("region", { name: "Calendário mensal" });
  const dia = (data: string) => mes.locator(`button:has(time[datetime="${data}"])`);
  const lista = page.locator(".agenda-resumo-do-mes");
  await botao("Mês").click();
  await expect(dia("2026-04-08")).toHaveAccessibleName(/0 compromissos/);
  await botao("Novo evento").click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Oficina de desenho");
  await nova.getByLabel("Data", { exact: true }).fill("2026-04-08");
  await botao("Salvar compromisso").click();
  await expect(dia("2026-04-08")).toContainText("Oficina de desenho");
  await dia("2026-04-08").click();
  await lista.getByRole("button", { name: /^Oficina de desenho/ }).click();
  const editar = page.getByRole("dialog", { name: "Editar evento" });
  await editar.getByLabel("Título", { exact: true }).fill("Oficina de pintura");
  await editar.getByLabel("Data", { exact: true }).fill("2026-04-27");
  await botao("Salvar compromisso").click();
  await expect(dia("2026-04-27")).toContainText("Oficina de pintura");
  await expect(dia("2026-04-08")).toHaveAccessibleName(/0 compromissos/);
  await botao("Próximo mês").click();
  await expect(dia("2026-05-25")).toHaveAccessibleName(/0 compromissos/);
  await botao("Mês anterior").click();
  await expect(dia("2026-04-27")).toContainText("Oficina de pintura");
  await dia("2026-04-27").click();
  await lista.getByRole("button", { name: /^Oficina de pintura/ }).click();
  await editar.getByRole("button", { name: "Excluir", exact: true }).click();
  await botao("Excluir compromisso").click();
  await expect(editar).toBeHidden();
  await expect(dia("2026-04-27")).toHaveAccessibleName(/0 compromissos/);
  await dia("2026-04-08").click();
  await expect(dia("2026-04-08")).toHaveAttribute("aria-pressed", "true");
  await expect(dia("2026-04-27")).toHaveAccessibleName(/0 compromissos/);
});

test("durante a leitura do mês não presume dias livres e ignora blocos restritos", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "next", "o mês inteiro é uma consulta do serviço");
  await app.abrir();
  const ocupado = (data: string) => ({
    busy: true,
    starts_at: `${data}T12:00:00.000Z`,
    ends_at: `${data}T12:30:00.000Z`,
  });
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const response = await rota.fetch();
    const json = await response.json();
    json.data.occurrences.push(ocupado("2026-04-20"));
    await rota.fulfill({ response, json });
  });
  let liberar!: () => void;
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  await page.route("**/api/v1/consultas/mesDaAgenda*", async (rota) => {
    const response = await rota.fetch();
    const json = await response.json();
    json.data.mes.occurrences.push(ocupado("2026-04-08"));
    await espera;
    await rota.fulfill({ response, json });
  });
  const mes = page.getByRole("region", { name: "Calendário mensal" });
  const outroDia = mes.getByRole("button", { name: /, 8 de abril/ });
  try {
    await page.goto("/agenda?semana=2026-04-20");
    await page.getByRole("button", { name: "Mês", exact: true }).click();
    await expect(outroDia).toHaveAccessibleName(/Sem dados/);
    await expect(outroDia).not.toHaveAccessibleName(/0 compromissos/);
    await expect(outroDia).toContainText("—");
  } finally {
    liberar();
  }
  await expect(outroDia).toHaveAccessibleName(/0 compromissos/);
  await expect(mes.getByRole("button", { name: /, 20 de abril/ })).toHaveAccessibleName(
    /0 compromissos/,
  );
  await expect(mes).not.toContainText("Ocupado");
  await expect(page.locator(".agenda-resumo-do-mes")).not.toContainText("Ocupado");
});
