import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

const botao = (page: Page, nome: string) => page.getByRole("button", { name: nome, exact: true });
/** Clica uma vez e registra o que houve. So clica de novo se o menu continuar fechado. */
async function abrirMenu(page: Page) {
  const fechado = page.getByRole("button", { name: "Abrir menu", exact: true });
  const aberto = page.getByRole("button", { name: "Fechar menu", exact: true });
  let cliques = 0;
  await expect(async () => {
    if (await fechado.isVisible()) {
      await fechado.click({ timeout: 1000 });
      cliques++;
    }
    await expect(aberto).toBeVisible({ timeout: 700 });
  }).toPass({ timeout: 10000 });
  await page.waitForTimeout(300);
  await expect(aberto).toBeVisible();
  if (cliques > 1) test.info().annotations.push({ type: "cliques", description: String(cliques) });
}

async function preparar(page: Page) {
  await botao(page, "Adicionar livro").first().click();
  const cadastro = page.getByRole("dialog", { name: "Adicionar livro" });
  await cadastro.getByLabel("Título").fill("Livro sintético");
  await cadastro.getByLabel("Página atual").fill("84");
  await cadastro.getByLabel("Total de páginas").fill("240");
  await cadastro.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(cadastro).toBeHidden();
  await abrirMenu(page);
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await expect(page.getByText("Página 84 de 240")).toBeVisible();
}

test("resposta perdida: relê antes de repetir e alerta ao fechar com o valor mudado", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await preparar(page);
  const registrar = botao(page, "Registrar leitura");
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  const minutos = janela.getByLabel("Minutos lidos");
  const salvar = janela.getByRole("button", { name: "Salvar leitura" });
  const aviso = janela.getByRole("alert");

  await registrar.click();
  await minutos.fill("20");
  await app.perderProximaResposta();
  await salvar.click();
  await expect(aviso).toContainText("O registro pode já ter sido salvo.");
  const resumo =
    casca === "next" ? page.waitForResponse("**/consultas/resumoDaBiblioteca**") : undefined;
  await salvar.click();
  await resumo;
  await expect(janela).toBeHidden();
  await expect(page.getByText("20 min de leitura", { exact: true })).toBeVisible();

  await registrar.click();
  await minutos.fill("5");
  if (casca === "next") {
    await page.route(
      "**/api/v1/comandos",
      async (rota) => {
        await rota.fetch();
        await rota.fulfill({ status: 503, json: { error: { code: "indisponivel" } } });
      },
      { times: 1 },
    );
  } else {
    await page.evaluate(() => {
      window.memoria.proximaFalhaDeEnvio = "indisponivel";
    });
  }
  await salvar.click();
  await expect(aviso).toContainText("O registro pode já ter sido salvo.");
  await minutos.fill("6");
  await salvar.click();
  await expect(aviso).toContainText("O registro pode já ter sido salvo.");
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByText("25 min de leitura", { exact: true })).toBeVisible();
  const historico = page.getByRole("list", { name: "Registros de leitura" });
  await expect(historico.getByRole("listitem")).toHaveCount(3);
});

test("exclusão em conflito mostra a versão atual e relê o histórico ao cancelar", async ({
  page,
  app,
  casca,
  context,
}) => {
  await app.abrir();
  await preparar(page);
  await botao(page, "Excluir").click();
  const exclusao = page.getByRole("dialog", { name: "Excluir registro" });
  const excluir = exclusao.getByRole("button", { name: "Excluir registro" });

  if (casca === "next") {
    const outra = await context.newPage();
    try {
      await outra.goto(ENDERECOS.biblioteca);
      await botao(outra, "Corrigir").click();
      const correcao = outra.getByRole("dialog", { name: "Corrigir registro" });
      await correcao.getByLabel("Página em que parou").fill("120");
      await correcao.getByLabel("Minutos lidos").fill("25");
      await correcao.getByRole("button", { name: "Salvar correção" }).click();
      await expect(correcao).toBeHidden();
      await expect(outra.getByText("Página 120 de 240")).toBeVisible();
    } finally {
      await outra.close();
    }
  } else {
    await page.evaluate(() => window.memoria.corrigirPrimeiraLeitura(120, 25));
  }

  await excluir.click();
  await expect(exclusao.getByRole("alert")).toContainText("Este registro mudou em outro aparelho.");
  await expect(excluir).toBeDisabled();
  await exclusao.getByRole("button", { name: "Carregar versão atual" }).click();
  await expect(exclusao.getByRole("alert")).toContainText("Confira os valores antes de excluir.");
  await expect(exclusao.getByText("Dia", { exact: true })).toBeVisible();
  await expect(exclusao.getByText("120", { exact: true })).toBeVisible();
  await expect(exclusao.getByText("Antes, 84.", { exact: true })).toBeVisible();
  await expect(exclusao.getByText("25 min", { exact: true })).toBeVisible();
  await expect(exclusao.getByText("Antes, sem tempo anotado.", { exact: true })).toBeVisible();
  await expect(excluir).toBeEnabled();

  const releituras =
    casca === "next"
      ? [
          page.waitForRequest("**/consultas/historicoDeLeitura**"),
          page.waitForRequest("**/consultas/resumoDaBiblioteca**"),
        ]
      : [];
  const consultasAntes =
    casca === "next"
      ? null
      : await page.evaluate(() => ({
          resumo: window.memoria.consultasPorNome.resumoDaBiblioteca ?? 0,
          historico: window.memoria.consultasPorNome.historicoDeLeitura ?? 0,
        }));
  await exclusao.getByRole("button", { name: "Cancelar" }).click();
  await expect(exclusao).toBeHidden();
  await Promise.all(releituras);
  if (consultasAntes) {
    await expect
      .poll(() => page.evaluate(() => window.memoria.consultasPorNome.resumoDaBiblioteca ?? 0))
      .toBeGreaterThan(consultasAntes.resumo);
    await expect
      .poll(() => page.evaluate(() => window.memoria.consultasPorNome.historicoDeLeitura ?? 0))
      .toBeGreaterThan(consultasAntes.historico);
  }
  const historico = page.getByRole("list", { name: "Registros de leitura" });
  await expect(historico.getByRole("listitem")).toHaveCount(1);
  await expect(historico.getByText("Página 120", { exact: true })).toBeVisible();
  await expect(historico.getByText("25 min", { exact: true })).toBeVisible();
});

test("informa falta de conexão e de permissão ao abrir a Biblioteca", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  let acesso: "rede" | "permissao" = "rede";
  if (casca === "next") {
    await page.route("**/consultas/resumoDaBiblioteca**", (rota) =>
      acesso === "rede"
        ? rota.abort("connectionfailed")
        : rota.fulfill({ status: 403, json: { error: { code: "sem_permissao" } } }),
    );
  } else {
    await page.evaluate(() => {
      window.memoria.falhaDaBiblioteca = "sem_resposta";
    });
  }
  await abrirMenu(page);
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Sem conexão" })).toBeVisible();
  await expect(botao(page, "Adicionar livro")).toHaveCount(0);
  await expect(botao(page, "Adicionar filme ou série")).toHaveCount(0);
  await expect(page.locator(".avisos-sino")).toBeVisible();

  acesso = "permissao";
  if (casca !== "next") {
    await page.evaluate(() => {
      window.memoria.falhaDaBiblioteca = "sem_permissao";
    });
  }
  await botao(page, "Tentar de novo").click();
  await expect(page.getByRole("heading", { name: "Sem permissão" })).toBeVisible();
  await expect(botao(page, "Adicionar livro")).toHaveCount(0);
  await expect(botao(page, "Adicionar filme ou série")).toHaveCount(0);
  await expect(page.locator(".avisos-sino")).toBeVisible();
});

for (const largura of [320, 1440]) {
  test(`carga, erro e retomada conservam a posição do sino em ${largura}`, async ({
    page,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "O roteiro segura uma leitura da API real.");
    await page.setViewportSize({ width: largura, height: 900 });
    await app.abrir();
    let liberar = () => {};
    const espera = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    await page.route(
      "**/consultas/resumoDaBiblioteca**",
      async (rota) => {
        await espera;
        await rota.fulfill({ status: 503, json: { error: { code: "indisponivel" } } });
      },
      { times: 1 },
    );
    let inicial: { x: number; y: number; width: number; height: number } | null = null;
    try {
      await abrirMenu(page);
      await page
        .locator("#menu-destinos")
        .getByRole("link", { name: "Biblioteca", exact: true })
        .click();
      await expect(botao(page, "Adicionar livro")).toBeDisabled();
      await expect(botao(page, "Adicionar filme ou série")).toBeDisabled();
      inicial = await page.locator(".avisos-sino").boundingBox();
      if (!inicial) throw new Error("Sino ausente durante a carga.");
    } finally {
      liberar();
    }
    await expect(page.getByRole("heading", { name: "Biblioteca indisponível" })).toBeVisible();
    await expect(botao(page, "Adicionar livro")).toHaveCount(0);
    await expect(botao(page, "Adicionar filme ou série")).toHaveCount(0);
    expect(await page.locator(".avisos-sino").boundingBox()).toEqual(inicial);
    await botao(page, "Tentar de novo").click();
    await expect(botao(page, "Adicionar livro")).toBeEnabled();
    await expect(botao(page, "Adicionar filme ou série")).toBeEnabled();
    expect(await page.locator(".avisos-sino").boundingBox()).toEqual(inicial);
  });
}

test("mantém o livro visível enquanto atualiza após o segundo cadastro", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O roteiro segura uma leitura da API real.");
  await app.abrir();
  await preparar(page);
  let liberar = () => {};
  const resposta = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  await page.route(
    "**/consultas/resumoDaBiblioteca**",
    async (rota) => {
      await resposta;
      await rota.continue();
    },
    { times: 1 },
  );
  try {
    await botao(page, "Adicionar livro").first().click();
    const cadastro = page.getByRole("dialog", { name: "Adicionar livro" });
    await cadastro.getByLabel("Título").fill("Segundo livro sintético");
    await cadastro.getByLabel("Página atual").fill("10");
    await cadastro.getByLabel("Total de páginas").fill("50");
    await cadastro.getByRole("button", { name: "Adicionar ao painel" }).click();
    await expect(cadastro).toBeHidden();
    await expect(page.getByText("Página 84 de 240")).toBeVisible();
    await expect(page.getByText("Adicione um livro para acompanhar sua leitura.")).toHaveCount(0);
  } finally {
    liberar();
  }
  await expect(page.getByText("Página 10 de 50")).toBeVisible();
});

test("volta fecha só a janela e devolve o foco ao acionador", async ({ page, app }) => {
  await app.abrir();
  await preparar(page);
  const registrar = botao(page, "Registrar leitura");
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await registrar.click();
  await expect(janela).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(janela).toBeHidden();
  await expect(page).toHaveURL(ENDERECOS.biblioteca);
  await expect(registrar).toBeFocused();

  await registrar.click();
  await expect(janela).toBeVisible();
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toBeHidden();
  await page.evaluate(() => history.back());
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

const noMac = () => test.info().project.name.startsWith("mac-");
const simularAceiteNoMac = (page: Page, aceito: boolean) =>
  page.evaluate((aceito) => {
    if (!("ponteSimulada" in window)) throw new Error("Roteiro sem a ponte do Mac.");
    const ponte = window.ponteSimulada as { pedirAceite(): void; aceitar(): void };
    if (aceito) ponte.aceitar();
    else {
      ponte.pedirAceite();
      window.dispatchEvent(new Event("focus"));
    }
  }, aceito);

async function cobrirJanela(page: Page, casca: "next" | "memoria", coberta: boolean) {
  if (noMac()) {
    const conferir = page.getByRole("button", { name: "Já aceitei", exact: true });
    if (coberta) {
      await simularAceiteNoMac(page, false);
      await expect(conferir).toBeVisible();
      // O aceite já foi feito no navegador. A cobertura só sai quando a casca conferir.
      await simularAceiteNoMac(page, true);
    } else {
      await conferir.click();
      await expect(conferir).toHaveCount(0);
    }
    return;
  }
  await page.evaluate(
    ({ coberta, casca }) => {
      if (casca === "memoria") {
        if (coberta) sessionStorage.setItem("segurarJanelasDeProva", "sim");
        else sessionStorage.removeItem("segurarJanelasDeProva");
        window.dispatchEvent(new Event("cobertura-de-prova"));
        return;
      }
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (coberta ? "hidden" : "visible"),
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    },
    { coberta, casca },
  );
  if (casca === "next") {
    if (coberta)
      await expect(page.locator("[data-com-conta]")).toHaveAttribute(
        "data-sessao-por-conferir",
        "",
      );
    else
      await expect(page.locator("[data-com-conta]")).not.toHaveAttribute(
        "data-sessao-por-conferir",
      );
  }
}

test("Corrigir protege alterações ao voltar, usar Escape e fechar", async ({ page, app }) => {
  await app.abrir();
  await preparar(page);
  const corrigir = botao(page, "Corrigir");
  const janela = page.getByRole("dialog", { name: "Corrigir registro" });
  const pagina = janela.getByLabel("Página em que parou");
  const continuar = janela.getByRole("button", { name: "Continuar editando" });
  await corrigir.click();
  await expect(pagina).toHaveValue("84");
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();

  await corrigir.click();
  await pagina.fill("96");
  const saidas = {
    Esc: () => page.keyboard.press("Escape"),
    Voltar: () => page.evaluate(() => history.back()),
    "Salto de duas entradas": () => page.evaluate(() => history.go(-2)),
    Fechar: () => janela.getByRole("button", { name: "Fechar" }).click(),
  };
  for (const [nome, sair] of Object.entries(saidas)) {
    await test.step(nome, async () => {
      await sair();
      await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
      await expect(page).toHaveURL(ENDERECOS.biblioteca);
      await expect(continuar).toBeFocused();
      await continuar.click();
      await expect(pagina).toHaveValue("96");
    });
  }
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações", exact: true }).click();
  await expect(janela).toBeHidden();
  await expect(corrigir).toBeFocused();
  await expect(page.getByText("Página 84 de 240")).toBeVisible();
});

test("Esc repetido durante o envio mantém a janela de leitura aberta", async ({ page, app }) => {
  await app.abrir();
  await preparar(page);
  await botao(page, "Registrar leitura").click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  const minutos = janela.getByLabel("Minutos lidos");
  await minutos.fill("20");
  const liberar = await app.segurarEnvio();
  try {
    const salvar = janela.getByRole("button", { name: "Salvar leitura" });
    await salvar.click();
    await expect(salvar).toBeDisabled();
    for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
    await expect(janela).toBeVisible();
    await expect(minutos).toHaveValue("20");
  } finally {
    await liberar("sem_chegar");
  }
  await expect(janela.getByRole("alert")).toContainText("O registro pode já ter sido salvo.");
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toBeHidden();
});

test("aceite pendente oferece o link na janela de leitura", async ({ page, app, casca }) => {
  await app.abrir();
  await preparar(page);
  await botao(page, "Registrar leitura").click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await janela.getByLabel("Minutos lidos").fill("20");
  if (casca === "next") {
    await page.route(
      "**/api/v1/comandos",
      (rota) =>
        rota.fulfill({
          status: 403,
          json: {
            error: { code: "aceite_pendente", message: "Leia e aceite os textos para continuar." },
          },
        }),
      { times: 1 },
    );
  } else {
    await page.evaluate(() => {
      window.memoria.proximaFalhaDeEnvio = "aceite_pendente";
    });
  }
  await janela.getByRole("button", { name: "Salvar leitura" }).click();
  if (noMac()) {
    await expect(page.getByRole("button", { name: "Abrir o aceite no navegador" })).toBeVisible();
    await expect(janela).toBeHidden();
    await page.getByRole("button", { name: "Já aceitei", exact: true }).click();
    await expect(janela).toBeVisible();
    await expect(janela.getByLabel("Minutos lidos")).toHaveValue("20");
    return;
  }
  const aceite = janela.getByRole("link", { name: "Ler e aceitar os textos" });
  await expect(aceite).toHaveAttribute("href", "/aceite");
  await expect(aceite).toHaveAttribute("target", "_blank");
});

test("Corrigir fecha depois de salvo quando a casca volta e protege uma nova edição", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await preparar(page);
  await botao(page, "Corrigir").click();
  const janela = page.getByRole("dialog", { name: "Corrigir registro", includeHidden: true });
  const pagina = janela.getByLabel("Página em que parou");

  await pagina.fill("90");
  const liberar = await app.segurarEnvio();
  try {
    const salvar = janela.getByRole("button", { name: "Salvar correção" });
    await salvar.click();
    await expect(salvar).toBeDisabled();
    await cobrirJanela(page, casca, true);
  } finally {
    await liberar();
  }
  // Soltar o pedido só libera a rede. A casca ainda precisa estar coberta quando a tela recebe a leitura salva.
  const paginaSalva = page.getByText("Página 90 de 240", { exact: true });
  await expect(paginaSalva).toHaveCount(1);
  await expect(janela).toHaveAttribute("open", "");
  await cobrirJanela(page, casca, false);
  await expect(paginaSalva).toBeVisible();
  await expect(janela).toHaveCount(0);
  await botao(page, "Corrigir").click();
  await expect(janela).toBeVisible();
  await expect(pagina).toHaveValue("90");

  await pagina.fill("96");
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await cobrirJanela(page, casca, true);
  const descartar = janela.getByRole("button", {
    name: "Descartar alterações",
    exact: true,
    includeHidden: true,
  });
  // Coberta, dispare a ação diretamente para conferir a trava de fechamento.
  await descartar.evaluate((botao: HTMLButtonElement) => botao.click());
  await expect(pagina).toHaveValue("96");
  await cobrirJanela(page, casca, false);
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(pagina).toHaveValue("96");

  await pagina.fill("100");
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(pagina).toHaveValue("100");
});

test("falha na releitura conserva o livro, o histórico e o acionador", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await preparar(page);
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(botao(page, "Registrar leitura")).toBeVisible();
  await abrirMenu(page);
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  const registrar = botao(page, "Registrar leitura");
  const historico = page.getByRole("list", { name: "Registros de leitura" });
  await expect(historico.getByText("Página 84", { exact: true })).toBeVisible();
  await registrar.click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura" });
  await janela.getByLabel("Minutos lidos").fill("13");
  if (casca === "next") {
    for (const consulta of ["resumoDaBiblioteca", "historicoDeLeitura", "leituraAtual"]) {
      await page.route(`**/consultas/${consulta}**`, (rota) =>
        rota.fulfill({
          status: 503,
          json: { error: { code: "indisponivel" } },
        }),
      );
    }
  } else {
    await page.evaluate(() => {
      window.memoria.falhaDaBiblioteca = "sem_resposta";
    });
  }
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("A atualização falhou. A Biblioteca mostra os últimos dados disponíveis."),
  ).toBeVisible();
  await expect(
    page
      .locator(".biblioteca-titulo")
      .getByRole("button", { name: "Adicionar livro", exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .locator(".biblioteca-titulo")
      .getByRole("button", { name: "Adicionar filme ou série", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("A atualização falhou. O histórico mostra os últimos dados disponíveis."),
  ).toBeVisible();
  await expect(janela.getByLabel("Minutos lidos")).toHaveValue("13");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toBeHidden();
  await expect(registrar).toBeFocused();
  await expect(page.getByText("Página 84 de 240")).toBeVisible();
  await expect(historico.getByText("Página 84", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await expect(
    page.getByText("A atualização falhou. A leitura atual mostra os últimos dados disponíveis."),
  ).toBeVisible();
  await expect(botao(page, "Registrar leitura")).toBeVisible();
});

test("registro salvo com a janela coberta fecha ao descobrir e abre outro formulário vazio", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  await preparar(page);
  await botao(page, "Registrar leitura").click();
  const janela = page.getByRole("dialog", { name: "Registrar leitura", includeHidden: true });
  const minutos = janela.getByLabel("Minutos lidos");
  const salvar = janela.getByRole("button", { name: "Salvar leitura", includeHidden: true });
  const liberar = await app.segurarEnvio();
  await minutos.fill("7");
  try {
    await salvar.click();
    await expect(salvar).toBeDisabled();
    await cobrirJanela(page, casca, true);
  } finally {
    await liberar();
  }
  await expect(janela.getByRole("status", { includeHidden: true })).toHaveText(
    "Leitura registrada.",
  );
  await expect(minutos).toHaveValue("");
  await expect(salvar).toBeDisabled();
  const leituraSalva = page.getByText("7 min de leitura", { exact: true });
  await expect(leituraSalva).toHaveCount(1);
  await cobrirJanela(page, casca, false);
  await expect(janela).toHaveCount(0);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(leituraSalva).toBeVisible();
  const historico = page.getByRole("list", { name: "Registros de leitura" });
  // O primeiro registro veio da página inicial do livro; só um registra os sete minutos.
  await expect(historico.getByRole("listitem")).toHaveCount(2);
  await expect(historico.getByText("7 min", { exact: true })).toHaveCount(1);

  await botao(page, "Registrar leitura").click();
  await expect(janela).toBeVisible();
  await expect(minutos).toHaveValue("");
  await expect(janela.getByLabel("Página em que parou")).toHaveValue("");
  await expect(salvar).toBeEnabled();
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(historico.getByRole("listitem")).toHaveCount(2);
});
