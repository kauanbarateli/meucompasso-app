/**
 * O filtro por conta e o detalhe do compromisso conectado. A leitura da semana e o comando
 * são respondidos aqui, com dados sintéticos: não há conta externa nem serviço de fora.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { COMANDOS } from "./envios.ts";

test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

// A tela relê a semana depois de cada escolha: a última leitura pode estar no ar quando o caso
// acaba, e a resposta dela seria descartada no meio da rota.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

const PESSOAL = "00000000-0000-4000-8000-00000000a001";
const TRABALHO = "00000000-0000-4000-8000-00000000a002";

interface Filtro {
  own_visible: boolean;
  hidden_connections: string[];
}

function compromisso(dia: string, conexao: string, conta: string, titulo: string, hora: number) {
  const id = `00000000-0000-4000-8000-0000000000${hora}`;
  const inicio = `${String(hora).padStart(2, "0")}:00`;
  return {
    event_id: id,
    original_date: dia,
    title: titulo,
    category: "meetings",
    external: {
      original: null,
      category_key: `chave-${hora}`,
      category_override: null,
      response: "aceito",
      sources: [
        {
          connection_id: conexao,
          connection_label: conta,
          event_id: id,
          calendar_id: "00000000-0000-4000-8000-00000000ca01",
          occurrence_key: JSON.stringify([`evento-${hora}`, "unico"]),
          title: titulo,
          location: "Sala sintética",
          meeting_url: null,
          self_response: "accepted",
          attendees_incomplete: true,
          attendees: [
            { name: "Pessoa Sintética", email: "pessoa@exemplo.invalid", response: "tentative" },
          ],
        },
      ],
    },
    // São Paulo está três horas atrás.
    starts_at: `${dia}T${String(hora + 3).padStart(2, "0")}:00:00.000Z`,
    ends_at: `${dia}T${String(hora + 4).padStart(2, "0")}:00:00.000Z`,
    schedule: { date: dia, time_zone: "America/Sao_Paulo", time: inicio, duration_minutes: 60 },
  };
}

/** Semana com duas contas; o filtro enviado passa a valer nas leituras seguintes. */
async function comDuasContas(page: Page, edicao = false) {
  const guardado: {
    filtro: Filtro;
    versao: number;
    enviados: unknown[];
    leituraRetida?: { entrou: () => void; liberar: Promise<void>; concluiu: () => void };
    envioRetido?: { entrou: () => void; liberar: Promise<void> };
    recusarProximo?: boolean;
  } = {
    filtro: { own_visible: true, hidden_connections: [] },
    versao: 1,
    enviados: [],
  };
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    const dia: string = corpo.data.starts_on;
    corpo.data.google = {
      version: guardado.versao,
      filter: guardado.filtro,
      retention_start: "2000-01-01T00:00:00.000Z",
      accounts: [
        [PESSOAL, "Conta pessoal"],
        [TRABALHO, "Conta de trabalho"],
      ].map(([id, label]) => ({
        id,
        label,
        status: "active",
        reason: null,
        updated_at: `${dia}T11:00:00.000Z`,
        delayed_since: null,
      })),
    };
    corpo.data.occurrences = [
      compromisso(dia, PESSOAL, "Conta pessoal", "Consulta sintética", 10),
      compromisso(dia, TRABALHO, "Conta de trabalho", "Revisão sintética", 14),
    ].filter((item) =>
      item.external.sources.every(
        (fonte) => !guardado.filtro.hidden_connections.includes(fonte.connection_id),
      ),
    );
    if (edicao) {
      corpo.data.google_write_available = true;
      for (const item of corpo.data.occurrences) {
        for (const fonte of item.external.sources)
          Object.assign(fonte, {
            calendar_is_owner: true,
            organizer_self: true,
            guests_can_modify: true,
            write_granted: true,
            recurring: false,
          });
      }
    }
    if (guardado.leituraRetida && guardado.versao === 2) {
      const leitura = guardado.leituraRetida;
      delete guardado.leituraRetida;
      leitura.entrou();
      await leitura.liberar;
      await rota.fulfill({ response: resposta, json: corpo });
      leitura.concluiu();
      return;
    }
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route(COMANDOS, async (rota) => {
    const pedido = rota.request().postDataJSON();
    if (pedido.command !== "alterarPreferenciaGoogle") return rota.fallback();
    guardado.enviados.push(pedido.changes);
    if (guardado.envioRetido && guardado.versao === 2) {
      const envio = guardado.envioRetido;
      delete guardado.envioRetido;
      envio.entrou();
      await envio.liberar;
    }
    if (guardado.recusarProximo) {
      guardado.recusarProximo = false;
      await rota.fulfill({
        json: {
          receipt: {
            operation_id: pedido.operation_id,
            entity_id: pedido.entity_id,
            result: "rejected",
            code: "invalido",
            message: "Recusado.",
            version: guardado.versao,
          },
        },
      });
      return;
    }
    if (pedido.changes.filter) guardado.filtro = pedido.changes.filter.next;
    guardado.versao += 1;
    await rota.fulfill({
      json: {
        receipt: {
          operation_id: pedido.operation_id,
          entity_id: pedido.entity_id,
          result: "applied",
          version: guardado.versao,
        },
      },
    });
  });
  return guardado;
}

test("o filtro por conta funciona pelo teclado, esconde a conta e diz quando nada sobra", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await app.abrir();
  const guardado = await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const pessoal = page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ });
  const trabalho = page.getByRole("button", { name: /Revisão sintética.*Conta de trabalho/ });
  await expect(pessoal).toBeVisible();
  await expect(trabalho).toBeVisible();

  const contas = page.getByRole("button", { name: "Calendários", exact: true });
  await expect(contas).toHaveAttribute("aria-expanded", "false");
  await contas.focus();
  await page.keyboard.press("Enter");
  await expect(contas).toHaveAttribute("aria-expanded", "true");
  const lista = page.getByRole("group", { name: "Contas exibidas" });
  await lista.getByRole("checkbox", { name: "Conta de trabalho" }).focus();
  await page.keyboard.press("Space");
  await expect(trabalho).toHaveCount(0);
  await expect(pessoal).toBeVisible();
  await expect(lista.getByRole("checkbox", { name: "Conta de trabalho" })).not.toBeChecked();
  expect(guardado.enviados).toEqual([
    {
      filter: {
        seen: { own_visible: true, hidden_connections: [] },
        next: { own_visible: true, hidden_connections: [TRABALHO] },
      },
    },
  ]);

  const proprios = lista.getByRole("checkbox").first();
  await proprios.uncheck();
  await lista.getByRole("checkbox", { name: "Conta pessoal" }).uncheck();
  await expect(
    page.getByText("Nenhuma conta selecionada. Escolha uma conta para ver compromissos."),
  ).toBeVisible();
});

test("uma leitura antiga não desfaz a escolha nova enquanto o serviço confirma", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await app.abrir();
  const guardado = await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Calendários", exact: true }).click();
  const conta = page.getByRole("checkbox", { name: "Conta de trabalho" });
  const leituraIniciada = Promise.withResolvers<void>();
  const liberarLeitura = Promise.withResolvers<void>();
  const leituraConcluida = Promise.withResolvers<void>();
  const envioIniciado = Promise.withResolvers<void>();
  const liberarEnvio = Promise.withResolvers<void>();
  guardado.leituraRetida = {
    entrou: leituraIniciada.resolve,
    liberar: liberarLeitura.promise,
    concluiu: leituraConcluida.resolve,
  };
  guardado.envioRetido = { entrou: envioIniciado.resolve, liberar: liberarEnvio.promise };
  try {
    await conta.uncheck();
    await leituraIniciada.promise;
    await conta.check();
    await envioIniciado.promise;
    const compromisso = page.getByRole("button", { name: /Revisão sintética.*Conta de trabalho/ });
    await expect(conta).toBeChecked();
    await expect(compromisso).toBeVisible();
    liberarLeitura.resolve();
    await leituraConcluida.promise;
    // A grade recebeu de fato a leitura anterior: ainda não há o compromisso nessa resposta.
    await expect(compromisso).toHaveCount(0);
    await expect(conta).toBeChecked();
  } finally {
    liberarLeitura.resolve();
    liberarEnvio.resolve();
  }
  await expect(
    page.getByRole("button", { name: /Revisão sintética.*Conta de trabalho/ }),
  ).toBeVisible();
  await expect(conta).toBeChecked();
  expect(guardado.enviados).toHaveLength(2);
});

test("uma recusa explícita devolve a marca anterior e avisa", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await app.abrir();
  const guardado = await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Calendários", exact: true }).click();
  guardado.recusarProximo = true;
  await page.getByRole("checkbox", { name: "Conta de trabalho" }).click();
  await expect(
    page.getByText("Não foi possível guardar o filtro. Confira e tente de novo."),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Conta de trabalho" })).toBeChecked();
});

test("o compromisso conectado abre o detalhe de leitura e devolve o foco", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await app.abrir();
  const guardado = await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const cartao = page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ });
  await cartao.focus();
  await page.keyboard.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
  const linhas = detalhe.locator(".agenda-detalhe-externo > p");
  await expect(linhas.nth(0)).toHaveText(/ de .+ · 10:00 – 11:00$/);
  await expect(linhas.nth(1)).toHaveText("Sala sintética");
  await expect(linhas.nth(2)).toContainText("Sua resposta:");
  await expect(detalhe.getByText("Sala sintética")).toBeVisible();
  await expect(detalhe.getByText("Pessoa Sintética", { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(detalhe.getByText("Sala sintética")).toBeVisible();
  const caixa = await detalhe.boundingBox();
  if (!caixa) throw new Error("Janela sem caixa visível.");
  expect(caixa.x).toBeGreaterThanOrEqual(0);
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await expect(detalhe.getByText("Lista de convidados incompleta")).toBeVisible();
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveCount(0);

  await detalhe.getByLabel("Categoria", { exact: true }).selectOption("study");
  await expect(detalhe.getByLabel("Categoria", { exact: true })).toHaveValue("study");
  expect(guardado.enviados).toEqual([
    { category_change: { seen: null, next: { key: "chave-10", category: "study", seen: null } } },
  ]);

  await page.keyboard.press("Escape");
  await expect(detalhe).toBeHidden();
  await expect(cartao).toBeFocused();
});

test("no detalhe conectado aguarda a consulta e abre somente a transcrição vinculada", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  const liberar = Promise.withResolvers<void>();
  const iniciou = Promise.withResolvers<void>();
  const documento = "00000000-0000-4000-8000-00000000da01";
  await page.route("**/api/v1/consultas/detalheDaTranscricao*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          title: "Transcrição sintética vinculada",
          revision: 1,
          startedAt: "2026-03-16T14:00:00Z",
          durationMs: 15000,
          speakers: [],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/trechosDaTranscricao*", (rota) =>
    rota.fulfill({ json: { data: { revision: 1, items: [], nextOffset: null } } }),
  );
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", async (rota) => {
    expect(rota.request().method()).toBe("POST");
    expect(rota.request().url()).not.toContain("ocorrencia=");
    iniciou.resolve();
    await liberar.promise;
    await rota.fulfill({ json: { data: { document_id: documento } } });
  });
  try {
    await app.abrir();
    await comDuasContas(page);
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
    await iniciou.promise;
    const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
    await expect(detalhe).toBeVisible();
    await expect(detalhe.getByRole("button", { name: "Ver transcrição" })).toHaveCount(0);
    await expect(detalhe.getByRole("button", { name: "Criar nota" })).toHaveCount(0);
    liberar.resolve();
    await expect(detalhe.getByRole("button", { name: "Ver transcrição" })).toBeVisible();
    await expect(detalhe.getByRole("button", { name: "Criar nota" })).toHaveCount(0);
    await detalhe.getByRole("button", { name: "Ver transcrição" }).click();
    await expect(
      page.getByRole("heading", { name: "Transcrição sintética vinculada" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/drive(?:\?|$)/);
    expect(page.url()).not.toContain("Consulta");
  } finally {
    liberar.resolve();
  }
});

test("sem transcrição confirmada cria uma nota só com o título do evento", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  let criacoes = 0;
  const iniciou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", (rota) =>
    rota.fulfill({ json: { data: { document_id: null } } }),
  );
  await app.abrir();
  await comDuasContas(page);
  await page.route(COMANDOS, async (rota) => {
    const pedido = rota.request().postDataJSON();
    if (pedido.command === "criarNota") {
      criacoes++;
      expect(pedido.changes.title.next).toBe("Consulta sintética");
      iniciou.resolve();
      await liberar.promise;
    }
    await rota.fallback();
  });
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
  const botao = detalhe.getByRole("button", { name: "Criar nota" });
  await expect(botao).toBeVisible();
  try {
    await botao.dispatchEvent("click");
    await iniciou.promise;
    await botao.dispatchEvent("click");
  } finally {
    liberar.resolve();
  }
  await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue("Consulta sintética");
  await expect(page).toHaveURL(/\/notas(?:\?|$)/);
  expect(criacoes).toBe(1);
  expect(page.url()).not.toContain("Consulta");
  const guardado = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, sessao: { ...sessionStorage } }),
  );
  expect(guardado).not.toContain("Consulta sintética");
  expect(guardado).not.toContain("Pessoa Sintética");
});

test("resposta de nota preserva a edição aberta no Google", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  const iniciou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  let criacoes = 0;
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", (rota) =>
    rota.fulfill({ json: { data: { document_id: null } } }),
  );
  await page.route("**/api/v1/consultas/leituraAgendaGoogle*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          etag: "sintetico",
          descricao: "",
          titulo: "Consulta sintética",
          inicio: "2027-03-16T13:00:00Z",
          fim: "2027-03-16T14:00:00Z",
          local: null,
          selo: "sintetico",
          resumo: "",
          conta: "Conta pessoal",
          calendario: "Agenda",
          convidadosIncompletos: false,
          convidados: [],
          operacao: null,
        },
      },
    }),
  );
  await app.abrir();
  await comDuasContas(page, true);
  await page.route(COMANDOS, async (rota) => {
    if (rota.request().postDataJSON().command !== "criarNota") return rota.fallback();
    criacoes++;
    const resposta = await rota.fetch();
    iniciou.resolve();
    await liberar.promise;
    await rota.fulfill({ response: resposta });
  });
  try {
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
    const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
    const nota = detalhe.getByRole("button", { name: "Criar nota" });
    await nota.click();
    await iniciou.promise;
    await detalhe.getByRole("button", { name: "Alterar no Google" }).click();
    const edicao = page.getByRole("dialog", { name: "Alterar evento no Google" });
    await edicao.getByRole("button", { name: "Abrir edição" }).click();
    const texto = edicao.getByLabel("Descrição");
    await texto.fill("Texto sintético ainda não salvo");
    const resposta = page.waitForResponse(
      (r) => r.url().includes("/comandos") && r.request().postDataJSON().command === "criarNota",
    );
    liberar.resolve();
    await resposta;
    await expect
      .poll(() =>
        page
          .locator("dialog.agenda-externa")
          .evaluate((el) => el.querySelector('button[aria-busy="true"]') === null),
      )
      .toBe(true);
    await expect(texto).toHaveValue("Texto sintético ainda não salvo");
    await expect(page).toHaveURL(/\/agenda/);
    await edicao.getByRole("button", { name: "Voltar" }).click();
    await edicao.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(edicao).toBeHidden();
    await nota.click();
    await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue("Consulta sintética");
    await expect(page).toHaveURL(/\/notas(?:\?|$)/);
    expect(criacoes).toBe(1);
  } finally {
    liberar.resolve();
  }
});

test("resposta de nota com a tela coberta deixa a ação utilizável", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  const iniciou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", (rota) =>
    rota.fulfill({ json: { data: { document_id: null } } }),
  );
  await app.abrir();
  await comDuasContas(page);
  await page.route(COMANDOS, async (rota) => {
    if (rota.request().postDataJSON().command !== "criarNota") return rota.fallback();
    const resposta = await rota.fetch();
    iniciou.resolve();
    await liberar.promise;
    await rota.fulfill({ response: resposta });
  });
  try {
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
    const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
    await detalhe.getByRole("button", { name: "Criar nota" }).click();
    await iniciou.promise;
    await page.evaluate(() =>
      document.querySelector("[data-com-conta]")?.setAttribute("data-sessao-por-conferir", ""),
    );
    const resposta = page.waitForResponse(
      (r) => r.url().includes("/comandos") && r.request().postDataJSON().command === "criarNota",
    );
    liberar.resolve();
    await resposta;
    await expect
      .poll(() =>
        page
          .locator("dialog.agenda-externa")
          .evaluate((el) => el.querySelector('button[aria-busy="true"]') === null),
      )
      .toBe(true);
    await page.evaluate(() =>
      document.querySelector("[data-com-conta]")?.removeAttribute("data-sessao-por-conferir"),
    );
    await expect(detalhe).toBeVisible();
    await detalhe.getByRole("button", { name: "Criar nota" }).click();
    await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue("Consulta sintética");
    await expect(page).toHaveURL(/\/notas(?:\?|$)/);
  } finally {
    liberar.resolve();
  }
});

test("resposta tardia de nota não tira a pessoa da tela escolhida", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  const iniciou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", (rota) =>
    rota.fulfill({ json: { data: { document_id: null } } }),
  );
  await app.abrir();
  await comDuasContas(page);
  await page.route(COMANDOS, async (rota) => {
    if (rota.request().postDataJSON().command !== "criarNota") return rota.fallback();
    const resposta = await rota.fetch();
    iniciou.resolve();
    await liberar.promise;
    await rota.fulfill({ response: resposta });
  });
  try {
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
    const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
    await detalhe.getByRole("button", { name: "Criar nota" }).click();
    await iniciou.promise;
    await detalhe.getByRole("button", { name: "Voltar" }).click();
    await page.getByRole("link", { name: "Tarefas", exact: true }).click();
    await expect(page).toHaveURL(/\/tarefas/);
    const resposta = page.waitForResponse(
      (r) => r.url().includes("/comandos") && r.request().postDataJSON().command === "criarNota",
    );
    liberar.resolve();
    await resposta;
    await page.waitForTimeout(200);
    await expect(page).toHaveURL(/\/tarefas/);
  } finally {
    liberar.resolve();
  }
});

test("falha da consulta não troca a ação por criar nota", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", (rota) =>
    rota.fulfill({ status: 503, json: { error: { code: "indisponivel" } } }),
  );
  await app.abrir();
  await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const leu = page.waitForResponse((resposta) =>
    resposta.url().includes("transcricaoDaOcorrencia"),
  );
  await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
  await leu;
  const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
  await expect(detalhe).toBeVisible();
  await expect(detalhe.getByRole("button", { name: "Ver transcrição" })).toHaveCount(0);
  await expect(detalhe.getByRole("button", { name: "Criar nota" })).toHaveCount(0);
});

test("com Reuniões desligado oferece nota sem consultar transcrição", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  let consultas = 0;
  await page.route("**/api/v1/consultas/escolhasDeModulos*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    for (const area of corpo.data.modulos) if (area.modulo === "reunioes") area.desativado = true;
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", async (rota) => {
    consultas++;
    await rota.fulfill({ json: { data: { document_id: null } } });
  });
  await app.abrir();
  await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
  await expect(detalhe.getByRole("button", { name: "Criar nota" })).toBeVisible();
  expect(consultas).toBe(0);
});

test("com Notas desligado não oferece criar nota após confirmar ausência", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await page.route("**/api/v1/consultas/escolhasDeModulos*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    for (const area of corpo.data.modulos) if (area.modulo === "notas") area.desativado = true;
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route("**/api/v1/consultas/transcricaoDaOcorrencia*", (rota) =>
    rota.fulfill({ json: { data: { document_id: null } } }),
  );
  await app.abrir();
  await comDuasContas(page);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const leu = page.waitForResponse((resposta) =>
    resposta.url().includes("transcricaoDaOcorrencia"),
  );
  await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
  await leu;
  const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
  await expect(detalhe.getByRole("button", { name: "Criar nota" })).toHaveCount(0);
  await expect(detalhe.getByRole("button", { name: "Ver transcrição" })).toHaveCount(0);
});

test("criação e alteração no Google preservam texto ao pedir saída", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "os eventos conectados chegam pelo serviço");
  await page.route("**/api/v1/consultas/agendasGoogleParaCriar*", (rota) =>
    rota.fulfill({ json: { data: [] } }),
  );
  await page.route("**/api/v1/consultas/leituraAgendaGoogle*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          etag: "sintetico",
          descricao: "",
          titulo: "Consulta sintética",
          inicio: "2027-03-16T13:00:00Z",
          fim: "2027-03-16T14:00:00Z",
          local: null,
          selo: "sintetico",
          resumo: "",
          conta: "Conta pessoal",
          calendario: "Agenda",
          convidadosIncompletos: false,
          convidados: [],
          operacao: null,
        },
      },
    }),
  );
  await app.abrir();
  await comDuasContas(page, true);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const novo = page.getByRole("button", { name: /^Novo evento/ });
  await expect(novo).toHaveCount(1);
  // O botão já aparece enquanto a semana ainda não informou os calendários disponíveis.
  await expect(novo).toBeEnabled();
  await expect(novo).toHaveAttribute("aria-expanded", "false");
  const google = page.getByRole("button", { name: "Google Agenda", exact: true });
  await novo.press("Enter");
  await expect(novo).toHaveAttribute("aria-expanded", "true");
  await google.press("Enter");
  const criar = page.getByRole("dialog", { name: "Criar evento no Google" });
  await expect(criar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(criar).toHaveCount(0);
  await novo.click();
  await google.click();
  const diaInteiro = criar.getByRole("checkbox", { name: "Dia inteiro" });
  await diaInteiro.check();
  await page.keyboard.press("Escape");
  await expect(criar.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await criar.getByRole("button", { name: "Continuar editando" }).click();
  await expect(diaInteiro).toBeChecked();
  await diaInteiro.uncheck();
  const titulo = criar.getByLabel("Título", { exact: true });
  await titulo.pressSequentially("Título sintético");
  for (const saida of ["Escape", "Voltar", "navegador"] as const) {
    await titulo.focus();
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "navegador") await page.goBack();
    else await criar.getByRole("button", { name: "Voltar" }).click();
    await expect(criar.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(criar.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await criar.getByRole("button", { name: "Continuar editando" }).click();
    await expect(titulo).toHaveValue("Título sintético");
    await expect(titulo).toBeFocused();
  }
  await criar.getByRole("button", { name: "Voltar" }).click();
  await criar.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(criar).toHaveCount(0);
  await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Consulta sintética" });
  await detalhe.getByRole("button", { name: "Alterar no Google" }).click();
  const alterar = page.getByRole("dialog", { name: "Alterar evento no Google" });
  await alterar.getByRole("button", { name: "Abrir edição" }).click();
  const diaInteiroDaEdicao = alterar.getByRole("checkbox", { name: "Dia inteiro" });
  await diaInteiroDaEdicao.check();
  await page.keyboard.press("Escape");
  await expect(alterar.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await alterar.getByRole("button", { name: "Continuar editando" }).click();
  await expect(diaInteiroDaEdicao).toBeChecked();
  await diaInteiroDaEdicao.uncheck();
  const descricao = alterar.getByLabel("Descrição");
  await descricao.pressSequentially("Texto sintético");
  for (const saida of ["Escape", "Voltar", "navegador"] as const) {
    await descricao.focus();
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "navegador") await page.goBack();
    else await alterar.getByRole("button", { name: "Voltar" }).click();
    await expect(alterar.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await alterar.getByRole("button", { name: "Continuar editando" }).click();
    await expect(descricao).toHaveValue("Texto sintético");
    await expect(descricao).toBeFocused();
  }
  await alterar.getByRole("button", { name: "Voltar" }).click();
  await alterar.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(alterar).toHaveCount(0);
});

for (const caso of [
  { motivo: "rate_limited", estado: "proposed", texto: "pediu para esperar" },
  { motivo: "not_applied", estado: "proposed", texto: "Nada mudou" },
  { motivo: "confirmation_expired", estado: "proposed", texto: "Passaram 10 minutos" },
  { motivo: "no_permission", estado: "refused", texto: "não permite mais alterar" },
  { motivo: "version_changed", estado: "proposed", texto: "mudou no Google" },
] as const) {
  test(`Agenda explica ${caso.motivo} na confirmação`, async ({ page, app, casca }) => {
    test.skip(casca !== "next", "O roteiro simula a operação externa na API web.");
    const id = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0d02";
    await page.route("**/api/v1/consultas/leituraAgendaGoogle*", (rota) =>
      rota.fulfill({
        json: {
          data: {
            etag: "versao-sintetica",
            descricao: "",
            titulo: "Consulta sintética",
            inicio: "2027-03-16T13:00:00Z",
            fim: "2027-03-16T17:00:00Z",
            local: null,
            selo: "sintetico",
            resumo: "",
            conta: "Conta pessoal",
            calendario: "Agenda",
            convidadosIncompletos: false,
            convidados: [],
            operacao: { id, situacao: caso.estado },
          },
        },
      }),
    );
    await page.route("**/api/v1/consultas/detalheDaOperacao*", (rota) =>
      rota.fulfill({
        json: {
          data: {
            id,
            version: 1,
            status: caso.estado,
            reason: caso.motivo,
            seal: "selo-sintetico",
            expired: caso.motivo === "confirmation_expired",
            checking: false,
            can_repropose: false,
            repropose_from: null,
            content: {
              title: "Consulta sintética",
              action: "Salvar alteração",
              account: "Conta pessoal",
              destination: "Agenda",
              consequence: "O horário será alterado.",
              observed_version: "versao-sintetica",
              changes: [
                { field: "start", before: "2027-03-16T13:00:00Z", after: "2027-03-16T14:00:00Z" },
              ],
            },
          },
        },
      }),
    );
    await app.abrir();
    await comDuasContas(page, true);
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await page.getByRole("button", { name: /Consulta sintética.*Conta pessoal/ }).click();
    await page
      .getByRole("dialog", { name: "Consulta sintética" })
      .getByRole("button", { name: "Alterar no Google" })
      .click();
    const edicao = page.getByRole("dialog", { name: "Alterar evento no Google" });
    await edicao.getByRole("button", { name: "Abrir edição" }).click();
    const confirmacao = page.getByRole("dialog", { name: "Conferir alteração" });
    await expect(confirmacao).toContainText(caso.texto);
    if (caso.motivo === "version_changed") {
      await expect(confirmacao).toContainText("Fim");
      await expect(confirmacao).toContainText("14:00");
    }
    if (caso.motivo === "confirmation_expired") {
      await expect(confirmacao.getByRole("button", { name: "Conferir de novo" })).toBeVisible();
    }
  });
}
