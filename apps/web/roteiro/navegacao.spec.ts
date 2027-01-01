import { lerProduto } from "@app/base/produto";
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

test("menu anuncia a página ativa e abre Tarefas sem recarregar", async ({ page, app }) => {
  await app.abrir();
  const painel = page.getByRole("link", { name: "Painel", exact: true });
  const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
  await expect(painel).toHaveAttribute("aria-current", "page");
  await page.evaluate(() => {
    (window as Window & { provaNavegacao?: boolean }).provaNavegacao = true;
  });
  await tarefas.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(ENDERECOS.tarefas);
  await expect(tarefas).toHaveAttribute("aria-current", "page");
  expect(
    await page.evaluate(() => (window as Window & { provaNavegacao?: boolean }).provaNavegacao),
  ).toBe(true);
  await page.goBack();
  await expect(painel).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(tarefas).toHaveAttribute("aria-current", "page");
});

test("janela estreita mantém as ações disponíveis sem aviso", async ({ page, app }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await app.abrir();
  const aviso = page.getByRole("status").filter({ hasText: "Esta janela é estreita" });
  await expect(aviso).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Adicionar tarefa" }).first()).toBeEnabled();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(aviso).toBeHidden();
});

test("conta sintética aparece na saudação, no rodapé e em Meu perfil", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A consulta real será ligada na parte 2.");
  await page.clock.install({ time: new Date("2027-03-16T12:00:00Z") });
  await page.goto(ENDERECOS.painel);
  await expect(page.getByText("Bom dia, Clara.")).toBeVisible();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page).toHaveURL(ENDERECOS.ajustes);
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
  const perfil = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Meu perfil" }) });
  await expect(perfil.getByText("Clara Sintética")).toBeVisible();
  await expect(perfil.getByText("clara@exemplo.invalid")).toBeVisible();
  await expect(perfil.getByText("São Paulo (UTC−3)")).toBeVisible();
});

test("sem a conta, navegação e saudação continuam disponíveis", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A falha sintética existe na casca em memória.");
  await page.clock.install({ time: new Date("2027-03-16T12:00:00Z") });
  await page.goto(`${ENDERECOS.painel}?semConta=1`);
  await expect(page.getByText("Olá.")).toBeVisible();
  await expect(page.getByRole("link", { name: /minha conta/i })).toBeVisible();
  await expect(page.getByRole("link", { name: "Tarefas", exact: true })).toBeVisible();
});

test("cabeçalho continua legível sem a fotografia", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A conta sintética existe na casca em memória.");
  await page.clock.install({ time: new Date("2027-03-16T12:00:00Z") });
  await page.route("**/*.webp", (rota) => rota.abort());
  await page.goto(ENDERECOS.painel);
  await expect(page.getByRole("heading", { name: "Bom dia, Clara." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

for (const [endereco, titulo] of [
  [ENDERECOS.tarefas, "Tarefas"],
  [ENDERECOS.ajustes, "Ajustes"],
] as const) {
  test(`abre ${endereco} diretamente já na primeira pintura`, async ({ page, casca }) => {
    test.skip(
      casca !== "memoria",
      "A primeira pintura da casca Next será verificada em cenário autenticado.",
    );
    await page.addInitScript(() => {
      const observar = new MutationObserver(() => {
        const titulo = document.querySelector("main h1");
        if (titulo && !(window as Window & { primeiroTitulo?: string }).primeiroTitulo) {
          (window as Window & { primeiroTitulo?: string }).primeiroTitulo =
            titulo.textContent ?? "";
        }
      });
      observar.observe(document, { childList: true, subtree: true });
    });
    await page.goto(endereco);
    await expect(page.getByRole("heading", { name: titulo, exact: true }).first()).toBeAttached();
    expect(
      await page.evaluate(() => (window as Window & { primeiroTitulo?: string }).primeiroTitulo),
    ).toBe(titulo);
  });
}

test("cada tela tem um título principal e recebe foco ao navegar", async ({ page, app }) => {
  await app.abrir();
  await expect(page.locator("main h1")).toHaveCount(1);
  await page.getByRole("link", { name: "Tarefas", exact: true }).click();
  const titulo = page.getByRole("heading", { name: "Tarefas", exact: true });
  await expect(titulo).toBeVisible();
  await expect(titulo).toBeFocused();
  await expect(page.locator("main h1")).toHaveCount(1);
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeFocused();
  await expect(page.locator("main h1")).toHaveCount(1);
  await expect(page.getByRole("link", { name: /minha conta/i })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("a nova tentativa relê só o bloco defeituoso antes de remontá-lo", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "Os blocos de prova pertencem somente à casca de teste.");
  await page.goto("/exemplo?blocosDeProva=1");
  await expect(page.getByText("Disponível", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Tarefas", exact: true })).toBeVisible();
  await expect(page.getByText("Bloco defeituoso")).toBeVisible();
  const antes = await page.evaluate(() => ({ ...window.memoria.consultasPorNome }));
  await page.evaluate(() => {
    window.memoria.atrasoDasConsultas = 1200;
    window.repararBloco();
  });
  const botao = page
    .locator("section", {
      has: page.getByRole("heading", { name: "Bloco defeituoso", exact: true }),
    })
    .getByRole("button", { name: "Tentar novamente", exact: true });
  await botao.click();
  await expect(botao).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => window.memoria.consultasPorNome.tarefasDeHoje))
    .toBe((antes.tarefasDeHoje ?? 0) + 1);
  await expect(page.getByRole("heading", { name: "Bloco reparado" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Bloco reparado" })).toBeVisible();
  const depois = await page.evaluate(() => ({ ...window.memoria.consultasPorNome }));
  expect(depois.tarefasDeHoje).toBeGreaterThanOrEqual((antes.tarefasDeHoje ?? 0) + 1);
  expect(depois.exemploOutra).toBe(antes.exemploOutra);
});

test("erro na tela registrada mantém o menu e oferece retorno ao Painel", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A tela defeituosa é registrada só no teste.");
  await page.goto("/quebrada?blocosDeProva=1");
  await expect(page.getByRole("link", { name: "Tarefas", exact: true })).toBeVisible();
  await expect(page.getByText("Não foi possível abrir esta tela.")).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(page).toHaveURL(ENDERECOS.painel);
});

test("bloco lento oferece nova tentativa sem atrasar o outro e aceita resposta tardia", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A leitura lenta é sintética e só existe no teste.");
  await page.goto("/lenta?blocosDeProva=1");
  await expect(page.getByRole("heading", { name: "Bloco saudável" })).toBeVisible();
  const bloco = page.locator(".bloco-registrado").filter({
    has: page.getByRole("heading", { name: "Bloco lento", exact: true }),
  });
  const aviso = bloco.getByRole("status").filter({ hasText: "Ainda carregando." });
  await expect(bloco.getByText("Carregando bloco lento")).toBeVisible();
  await expect(aviso).toBeVisible({ timeout: 4500 });
  await expect(aviso.getByRole("button", { name: "Tentar novamente", exact: true })).toBeVisible();
  await expect(bloco.getByText("Chegou depois")).toBeVisible({ timeout: 5000 });
  await expect(bloco.getByText(/^(Atualizado às|Dados de) /)).toHaveCount(0);
});

test("dois blocos provocam uma única releitura na virada do dia", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "Os blocos de virada são sintéticos.");
  await page.clock.install({ time: new Date("2027-03-17T02:59:50Z") });
  await page.goto("/virada?blocosDeProva=1");
  await expect(page.getByText("2027-03-16")).toHaveCount(2);
  await expect
    .poll(() => page.evaluate(() => window.memoria.consultasPorNome.tarefasDeHoje))
    .toBe(1);
  await page.clock.fastForward(11_000);
  await expect(page.getByText("2027-03-17")).toHaveCount(2);
  await expect
    .poll(() => page.evaluate(() => window.memoria.consultasPorNome.tarefasDeHoje))
    .toBe(2);
});

test("acesso direto autenticado entrega o título correto na primeira resposta", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A primeira resposta do servidor existe na casca Next.");
  await app.abrir();
  for (const [endereco, titulo] of [
    [ENDERECOS.tarefas, "Tarefas"],
    [ENDERECOS.ajustes, "Ajustes"],
  ] as const) {
    const resposta = await page.goto(endereco);
    expect(resposta?.ok()).toBe(true);
    expect(await resposta?.text()).toContain(`>${titulo}</h1>`);
    await expect(page.getByRole("heading", { name: titulo, exact: true })).toBeVisible();
  }
});

test("menu reduzido fecha os espaços dos destinos ausentes", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  const painel = await page.getByRole("link", { name: "Painel", exact: true }).boundingBox();
  const tarefas = await page.getByRole("link", { name: "Tarefas", exact: true }).boundingBox();
  expect(painel).not.toBeNull();
  expect(tarefas).not.toBeNull();
  // A Cápsula alinha os atalhos em uma coluna. A busca fica abaixo deles.
  const busca = await page.locator(".menu-busca button").boundingBox();
  const caixa = await page.locator("aside.menu").boundingBox();
  expect(caixa?.x).toBe(12);
  expect(caixa?.width).toBe(76);
  expect(painel?.width).toBe(54);
  expect(painel?.height).toBe(54);
  expect(painel?.x).toBe(23);
  expect(tarefas?.x).toBe(painel?.x);
  expect(tarefas?.y).toBe((painel?.y ?? 0) + 58);
  expect(busca?.x).toBe(19);
  expect(busca?.y).toBeGreaterThan(tarefas?.y ?? 0);
  expect(busca?.width).toBe(62);
  expect(busca?.height).toBe(44);
  const icone = await page
    .getByRole("link", { name: "Painel", exact: true })
    .locator("svg")
    .boundingBox();
  expect(icone?.width).toBe(20);
});

test("o título recebe foco e mostra anel quando o navegador indica foco visível", async ({
  page,
  app,
}) => {
  await app.abrir();
  const tarefas = page.getByRole("link", { name: "Tarefas", exact: true });
  await tarefas.focus();
  await page.keyboard.press("Enter");
  const titulo = page.getByRole("heading", { name: "Tarefas", exact: true });
  await expect(titulo).toBeFocused();
  if (await titulo.evaluate((elemento) => elemento.matches(":focus-visible"))) {
    await expect(titulo).toHaveCSS("outline-style", "solid");
  }
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const tituloPainel = page.locator("main h1");
  await expect(tituloPainel).toBeFocused();
  if (await tituloPainel.evaluate((elemento) => elemento.matches(":focus-visible"))) {
    await expect(tituloPainel).toHaveCSS("outline-style", "solid");
  }
});

test("erro de uma seção de Ajustes preserva as demais e permite nova tentativa", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A seção defeituosa existe apenas na casca sintética.");
  await page.route("**/api/v1/exportacao", (rota) =>
    rota.fulfill({ json: { data: { status: "empty", expires_at: null, parts: [] } } }),
  );
  await page.goto(`${ENDERECOS.ajustes}?secoesDeProva=1`);
  await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Meu perfil", exact: true })).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Painel", exact: true }),
  ).toBeVisible();
  const defeituosa = page.locator("#ajustes-defeituosa");
  const pedirCopia = page.locator("#ajustes-baixar-dados").getByRole("button", {
    name: "Pedir uma cópia",
  });
  await page.locator("#abrir-ajustes-defeituosa").click();
  await expect(defeituosa.getByText("Seção defeituosa", { exact: true })).toBeVisible();
  await expect(pedirCopia).toHaveCount(0);
  await page.evaluate(() => window.repararSecao());
  await defeituosa.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(defeituosa.getByRole("heading", { name: "Seção reparada" })).toBeVisible();
  await page.locator(".ajustes-voltar").click();
  await expect(page.locator("#abrir-ajustes-defeituosa")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Meu perfil", exact: true })).toBeVisible();
  await page.locator("#abrir-ajustes-baixar-dados").click();
  await expect(pedirCopia).toBeEnabled();
});

for (const resposta of ["nula", "ausente", "vazia"] as const) {
  test(`conta ${resposta} preserva navegação e isola erro de perfil`, async ({ page, casca }) => {
    test.skip(casca !== "memoria", "A resposta malformada é sintética.");
    await page.goto(`${ENDERECOS.painel}?contaInvalida=${resposta}`);
    await expect(page.getByRole("heading", { name: "Olá.", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Minha conta", exact: true })).toBeVisible();
    await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
    await page.getByRole("link", { name: "Minha conta", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
    await expect(page.getByText("Não foi possível carregar seu perfil.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Painel", exact: true })).toBeVisible();
  });
}

test("fuso desconhecido da conta abre com a reserva, avisa e deixa trocar", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A resposta malformada é sintética.");
  await page.goto(`${ENDERECOS.painel}?contaInvalida=fuso`);
  // ADR 0040: a conta continua abrindo com o fuso de reserva, e o nome segue à vista.
  await expect(
    page.getByRole("heading", { name: /^(Bom dia|Boa tarde|Boa noite), Clara\.$/ }),
  ).toBeVisible();
  await expect(page.locator(".painel-cabecalho")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("link", { name: "Clara Sintética — Minha conta" })).toBeVisible();
  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await page.getByRole("link", { name: "Clara Sintética — Minha conta" }).click();
  const aviso = page.getByText("O sistema não reconhece mais este fuso. Escolha outro.");
  await expect(aviso).toBeVisible();
  await page.getByRole("button", { name: "Fuso horário: Fuso/Desconhecido. Trocar" }).click();
  const janela = page.getByRole("dialog", { name: "Trocar o fuso horário" });
  await janela.getByLabel("Cidade").fill("toquio");
  await janela.getByRole("radio", { name: "Tóquio (UTC+9)" }).check();
  await janela.getByRole("button", { name: "Usar este fuso" }).click();
  await expect(janela).toHaveCount(0);
  await expect(aviso).toHaveCount(0);
});

for (const resposta of ["vazia", "fuso"] as const) {
  test(`tarefas ${resposta} isolam a falha e preservam conta e navegação`, async ({
    page,
    casca,
  }) => {
    test.skip(casca !== "memoria", "A resposta malformada é sintética.");
    await page.goto(`${ENDERECOS.painel}?tarefasInvalidas=${resposta}`);
    await expect(page.getByText("Não foi possível carregar as tarefas.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Clara Sintética — Minha conta" })).toBeVisible();
    await page.getByRole("link", { name: "Clara Sintética — Minha conta" }).click();
    await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Painel", exact: true })).toBeVisible();
  });
}

test("respostas iniciais malformadas não derrubam navegação", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A primeira pintura é sintética.");
  await page.goto(
    `${ENDERECOS.painel}?iniciaisInvalidos=1&contaInvalida=ausente&tarefasInvalidas=vazia`,
  );
  await expect(page.getByRole("heading", { name: "Olá.", exact: true })).toBeVisible();
  await expect(page.getByText("Não foi possível carregar as tarefas.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Minha conta", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Tarefas", exact: true })).toBeVisible();
});

test("contador e bloco voltam juntos após resposta inválida e nova tentativa", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "A resposta malformada é sintética.");
  await page.goto(ENDERECOS.painel);
  await page.evaluate(() => window.memoria.tarefaDeOntem("Tarefa sintética atrasada"));
  await page.reload();
  const contador = page
    .getByRole("navigation")
    .getByRole("link", { name: /Tarefas/ })
    .locator(".menu-contador");
  await expect(contador).toHaveText("1");
  await page.evaluate(() => {
    window.memoria.tarefasInvalidas = "vazia";
    window.dispatchEvent(new Event("focus"));
  });
  const tarefas = page.locator("section", {
    has: page.getByRole("heading", { name: "Tarefas de hoje", exact: true }),
  });
  const aviso = tarefas.getByRole("status").filter({ hasText: "Não foi possível atualizar." });
  await expect(aviso).toBeVisible();
  await expect(contador).toHaveCount(0);
  await page.evaluate(() => {
    window.memoria.tarefasInvalidas = null;
  });
  await aviso.getByRole("button", { name: "Tentar de novo", exact: true }).click();
  await expect(aviso).toHaveCount(0);
  await expect(tarefas.getByText("Tarefa sintética atrasada")).toBeVisible();
  await expect(contador).toHaveText("1");
});

test("o título da aba acompanha a tela aberta e o histórico", async ({ page, app }) => {
  await app.abrir();
  const produto = lerProduto().nome;
  await expect(page).toHaveTitle(`Painel — ${produto}`);
  await page.getByRole("link", { name: "Tarefas", exact: true }).click();
  await expect(page).toHaveTitle(`Tarefas — ${produto}`);
  await page.getByRole("link", { name: /minha conta/i }).click();
  await expect(page).toHaveTitle(`Ajustes — ${produto}`);
  await page.goBack();
  await expect(page).toHaveTitle(`Tarefas — ${produto}`);
});

test("fronteira do contador preserva o menu original e o conteúdo", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "O contador que falha é sintético.");
  await page.goto(`${ENDERECOS.painel}?blocosDeProva=1&contadorQuebrado=1`);
  const menu = page.locator("aside.menu");
  await expect(menu).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await menu.getByRole("link", { name: "Tarefas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeVisible();
  await expect(menu).toBeVisible();
});

test("trocar de tela relê as tarefas compartilhadas", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "O dado muda por fora da leitura sintética.");
  await app.abrir();
  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await page.evaluate(() => window.memoria.tarefaDeOntem("Tarefa sintética externa"));
  await page.getByRole("link", { name: "Tarefas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tarefa sintética externa", exact: true }),
  ).toBeVisible();
});

test("Ajustes foca a seção pedida e volta ao item da lista mesmo depois de redimensionar", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "memoria", "O registro usa seções sintéticas na casca em memória.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ajustes?secoesDeProva=1");
  await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
  // O título da aba sai no mesmo passo em que o app passa a ouvir o endereço: antes dele, o
  // `popstate` abaixo se perde.
  await expect(page).toHaveTitle(/^Ajustes — /);
  await page.evaluate(() => {
    history.pushState(null, "", "/ajustes/dados-de-prova");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  const dados = page.getByRole("heading", { name: "Dados de prova", exact: true });
  await expect(dados).toBeFocused();
  await expect(page.locator(".ajustes-coluna > [id]")).toHaveCount(1);
  await expect(page.locator("#ajustes-defeituosa")).toHaveCount(0);
  await page.setViewportSize({ width: 1099, height: 900 });
  await expect(dados).toBeFocused();
  await page.goBack();
  const item = page.locator("#abrir-ajustes-dados-de-prova");
  await expect(item).toBeFocused();
  const lista = await page.locator(".ajustes-lista").boundingBox();
  const perfil = await page.locator("#ajustes-perfil").boundingBox();
  expect(perfil?.y).toBeGreaterThan((lista?.y ?? 0) + (lista?.height ?? 0));
  await item.press("Enter");
  await expect(dados).toBeFocused();
});

test("fronteira relata a falha de um bloco real sem conteúdo", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "O bloco defeituoso é sintético.");
  await page.goto("/exemplo?blocosDeProva=1&diagnosticoDeProva=1");
  await expect(page.getByText("Bloco defeituoso")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.avisosDeDiagnosticoDeProva))
    .toEqual([{ code: "falha_interface", screen: "painel" }]);
});

test("Ajustes abre cada endereço da lista diretamente e retorna pelo teclado", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "O servidor resolve o endereço de entrada.");
  test.setTimeout(120000);
  await app.abrir();
  await page.goto("/ajustes");
  const itens = page.locator(".ajustes-lista a");
  await expect(itens.first()).toBeVisible();
  const destinos = await itens.evaluateAll((links) =>
    links.map((a) => a.getAttribute("href") ?? ""),
  );
  expect(destinos).toEqual(
    expect.arrayContaining([
      "/ajustes/perfil",
      "/ajustes/aparencia",
      "/ajustes/menu",
      "/ajustes/atalhos",
    ]),
  );
  expect(new Set(destinos).size).toBe(destinos.length);
  for (const endereco of destinos) {
    const id = endereco.split("/").at(-1);
    expect((await page.goto(endereco))?.ok(), endereco).toBe(true);
    await expect(page.locator(`#ajustes-${id}`)).toBeVisible();
    await expect(page.locator(".ajustes-coluna > [id]")).toHaveCount(1);
    if (id === "aparencia") await expect(page.locator(".conta-previa-capa")).toBeVisible();
    if (id === "atalhos") await expect(page.locator(".atalhos-sem")).toHaveCount(0);
    await page.locator(".ajustes-voltar").press("Enter");
    await expect(page.locator(`#abrir-ajustes-${id}`)).toBeFocused();
  }
});
