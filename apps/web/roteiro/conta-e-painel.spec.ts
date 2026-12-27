import { randomBytes } from "node:crypto";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test("contador mostra atrasadas e muda antes da confirmação", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa sintética atrasada");
  await page.reload();
  const menu = page.getByRole("navigation", { name: "Navegação principal" });
  const tarefas = menu.getByRole("link", { name: /Tarefas/ });
  await expect(tarefas).toContainText("1");
  const soltar = await app.segurarEnvio();
  await page
    .locator(".tarefas-de-hoje")
    .getByRole("checkbox", { name: /Tarefa sintética atrasada/ })
    .click();
  await expect(tarefas).not.toContainText("1");
  await soltar();
});

test("cadastro leva ao primeiro acesso com menu e depois ao perfil real", async ({
  page,
  casca,
}) => {
  test.skip(casca !== "next", "Cadastro usa a casca web.");
  const email = `${randomBytes(6).toString("hex")}@exemplo.invalid`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/criar-conta");
  await page.getByLabel("Nome").fill("Pessoa Sintética");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(`cavalo-${randomBytes(6).toString("hex")}`);
  await page.getByLabel("Fuso horário").selectOption("America/Sao_Paulo");
  await page.getByRole("checkbox", { name: /li e aceito/i }).check();
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await expect(page.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();
  expect((await page.locator(".primeiro-registro").boundingBox())?.x).toBe(250);
  await page.getByRole("button", { name: "Fazer depois" }).click();
  await expect(page.getByRole("heading", { name: /Pessoa/ })).toBeVisible();
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText("São Paulo (UTC−3)")).toBeVisible();
});

test("sem resposta da conta, mostra saudação e acesso genéricos", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "A casca em memória retém a resposta da conta.");
  await page.goto(`${ENDERECOS.painel}?contaLenta=1`);
  await expect(page.getByRole("heading", { name: "Olá.", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Minha conta", exact: true })).toBeVisible();
});

test("a primeira pintura inclui a conta sem segundo pedido e não é compartilhada", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A primeira pintura é da casca web.");
  const consultas: string[] = [];
  let cache = "";
  page.on("request", (pedido) => {
    if (/\/api\/v1\/consultas\/(minhaConta|tarefasDeHoje)/.test(pedido.url()))
      consultas.push(pedido.url());
  });
  page.on("response", (resposta) => {
    if (
      resposta.request().isNavigationRequest() &&
      new URL(resposta.url()).pathname === ENDERECOS.painel
    ) {
      cache = resposta.headers()["cache-control"] ?? "";
    }
  });
  await app.abrir();
  await expect(page.getByRole("heading", { name: /Clara/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(consultas).toEqual([]);
  expect(cache).toMatch(/(?:private|no-store)/i);
});

test("troca de conta na mesma aba descarta resposta atrasada e contador anteriores", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A troca usa sessões web reais sintéticas.");
  await page.clock.install();
  await app.abrir();
  await app.tarefaDeOntem("Tarefa anterior sintética");
  await page.reload();
  await expect(page.getByRole("navigation").getByRole("link", { name: /Tarefas/ })).toContainText(
    "1",
  );

  let soltar = () => {};
  let notificar = () => {};
  const espera = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  const chegou = new Promise<void>((resolve) => {
    notificar = resolve;
  });
  await page.route(
    "**/api/v1/consultas/minhaConta**",
    async (rota) => {
      const resposta = await rota.fetch();
      notificar();
      await espera;
      await rota.fulfill({ response: resposta }).catch(() => {});
    },
    { times: 1 },
  );
  await page.clock.fastForward(61_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await chegou;
  await page.addInitScript((tarefas) => {
    const vigiar = () => {
      const texto = document.body?.textContent ?? "";
      const menu = document.querySelector(
        `nav[aria-label="Navegação principal"] a[href="${tarefas}"]`,
      );
      if (texto.includes("Clara Sintética") || /\b1\b/.test(menu?.textContent ?? "")) {
        (window as typeof window & { vazouAnterior?: boolean }).vazouAnterior = true;
      }
    };
    new MutationObserver(vigiar).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    document.addEventListener("DOMContentLoaded", vigiar);
  }, ENDERECOS.tarefas);
  await page.context().clearCookies();
  await page.goto("/criar-conta");
  await page.getByLabel("Nome").fill("Bruno Sintético");
  await page.getByLabel("E-mail").fill(`${randomBytes(6).toString("hex")}@exemplo.invalid`);
  await page.getByLabel("Senha").fill(`cavalo-${randomBytes(6).toString("hex")}`);
  await page.getByRole("checkbox", { name: /li e aceito/i }).check();
  await page.getByRole("button", { name: "Criar conta" }).click();
  await page.getByRole("button", { name: "Fazer depois" }).click();
  await expect(page.getByRole("heading", { name: /Bruno/ })).toBeVisible();
  soltar();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: /Tarefas/ }),
  ).not.toContainText("1");
  expect(
    await page.evaluate(
      () => (window as typeof window & { vazouAnterior?: boolean }).vazouAnterior ?? false,
    ),
  ).toBe(false);
});

for (const tema of ["light", "dark"] as const) {
  test(`captura o cadastro e a primeira tarefa em ${tema}`, async ({ page, casca }) => {
    test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "O cadastro é da casca web.");
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.goto("/criar-conta");
    await page.evaluate(() => document.fonts.ready);
    await capturarParaAprovacao(page, {
      ticket: "MC03-01",
      titulo: "Primeiro acesso",
      tela: "acesso",
      estado: "cadastro",
      tema: tema === "dark" ? "grafite" : "claro",
      largura: 1440,
    });
    await page.getByLabel("Nome").fill("Pessoa Sintética");
    await page.getByLabel("E-mail").fill(`${randomBytes(6).toString("hex")}@exemplo.invalid`);
    await page.getByLabel("Senha").fill(`cavalo-${randomBytes(6).toString("hex")}`);
    await page.getByRole("checkbox", { name: /li e aceito/i }).check();
    await page.getByRole("button", { name: "Criar conta" }).click();
    await page.getByLabel("Título da tarefa").fill("Organizar os próximos passos");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await capturarParaAprovacao(page, {
      ticket: "MC03-01",
      titulo: "Primeiro acesso",
      tela: "acesso",
      estado: "primeira-tarefa",
      tema: tema === "dark" ? "grafite" : "claro",
      largura: 1440,
    });
    await page.getByRole("button", { name: "Salvar no painel" }).click();
    await expect(page.getByRole("heading", { name: /Pessoa/ })).toBeVisible();
    await expect(page.getByText("Organizar os próximos passos")).toBeVisible();
  });

  test(`captura o Painel e os Ajustes em ${tema}`, async ({ page, casca }) => {
    test.skip(casca !== "next", "O perfil é da casca web.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    const acesso = await criarConta("America/Sao_Paulo", { nome: "Pessoa Sintética" });
    await entrar(page, acesso);
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    await janela.getByLabel("O que você precisa fazer?").fill("Organizar os próximos passos");
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    const salva = page.getByRole("dialog", { name: "Tarefa salva" });
    await expect(salva.getByText("Organizar os próximos passos")).toBeVisible();
    await page.getByRole("button", { name: "Voltar ao painel" }).click();
    await expect(page.getByRole("heading", { name: /Pessoa/ })).toBeVisible();
    await expect(salva).toBeHidden();
    const tarefas = page.getByRole("list", { name: "Tarefas de hoje", exact: true });
    await expect(tarefas.getByText("Organizar os próximos passos", { exact: true })).toHaveCount(1);
    await expect(
      tarefas.getByRole("checkbox", { name: "Organizar os próximos passos", exact: true }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await capturarParaAprovacao(page, {
      ticket: "MC03-01",
      titulo: "Primeiro acesso",
      tela: "acesso",
      estado: "painel",
      tema: tema === "dark" ? "grafite" : "claro",
      largura: 1440,
    });
    await page.getByRole("link", { name: /Minha conta/ }).click();
    await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await capturarParaAprovacao(page, {
      ticket: "MC03-01",
      titulo: "Primeiro acesso",
      tela: "acesso",
      estado: "ajustes",
      tema: tema === "dark" ? "grafite" : "claro",
      largura: 1440,
    });
  });
}

test("comando depois da releitura aparece ao voltar o foco sem duplicar", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A ordem é medida na casca web com o serviço.");
  await app.abrir();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Tarefa sintética para recarregar");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva" })).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  const caixa = page
    .locator(".tarefas-de-hoje")
    .getByRole("checkbox", { name: "Tarefa sintética para recarregar" });
  let capturada: { corpo: unknown; conta: string } | undefined;
  let avisar = () => {};
  let soltar = () => {};
  const recebeu = new Promise<void>((resolve) => {
    avisar = resolve;
  });
  const espera = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  await page.route(
    "**/api/v1/comandos",
    async (rota) => {
      capturada = {
        corpo: rota.request().postDataJSON(),
        conta: rota.request().headers()["x-app-account"] ?? "",
      };
      avisar();
      await espera;
      await rota.abort().catch(() => {});
    },
    { times: 1 },
  );
  await caixa.click();
  await caixa.click();
  await caixa.click();
  await recebeu;
  const releitura = page.waitForResponse("**/api/v1/consultas/tarefasDeHoje", { timeout: 5000 });
  await page.reload();
  await expect(caixa).toBeVisible();
  await releitura;
  await expect(caixa).not.toBeChecked();
  expect(capturada).toBeDefined();
  if (!capturada) throw new Error("Comando não capturado.");
  const envio = await page.request.post("/api/v1/comandos", {
    headers: { "x-app-account": capturada.conta, origin: new URL(page.url()).origin },
    data: capturada.corpo,
  });
  expect(envio.ok()).toBe(true);
  expect(await envio.json()).toMatchObject({ receipt: { result: "applied", version: 2 } });
  soltar();
  await expect(caixa).not.toBeChecked();
  const proxima = page.waitForResponse("**/api/v1/consultas/tarefasDeHoje");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await proxima;
  await expect(caixa).toBeChecked();
});

test("comando aplicado depois da pintura antiga aparece na releitura da recarga", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A ordem é medida na casca web com o serviço.");
  await app.abrir();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Tarefa sintética da pintura");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva" })).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  const caixa = page
    .locator(".tarefas-de-hoje")
    .getByRole("checkbox", { name: "Tarefa sintética da pintura" });
  let comando: { corpo: unknown; conta: string } | undefined;
  let avisarComando = () => {};
  let liberarComando = () => {};
  const recebido = new Promise<void>((resolve) => {
    avisarComando = resolve;
  });
  const aguardaComando = new Promise<void>((resolve) => {
    liberarComando = resolve;
  });
  await page.route(
    "**/api/v1/comandos",
    async (rota) => {
      comando = {
        corpo: rota.request().postDataJSON(),
        conta: rota.request().headers()["x-app-account"] ?? "",
      };
      avisarComando();
      await aguardaComando;
      await rota.abort().catch(() => {});
    },
    { times: 1 },
  );
  await caixa.click();
  await caixa.click();
  await caixa.click();
  await recebido;
  let avisarPintura = () => {};
  let liberarPintura = () => {};
  const pintou = new Promise<void>((resolve) => {
    avisarPintura = resolve;
  });
  const aguardaPintura = new Promise<void>((resolve) => {
    liberarPintura = resolve;
  });
  await page.route(
    "**/",
    async (rota) => {
      const resposta = await rota.fetch();
      avisarPintura();
      await aguardaPintura;
      await rota.fulfill({ response: resposta });
    },
    { times: 1 },
  );
  const recarga = page.reload();
  await pintou;
  if (!comando) throw new Error("Comando não capturado.");
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { "x-app-account": comando.conta, origin: new URL(page.url()).origin },
    data: comando.corpo,
  });
  expect(await resposta.json()).toMatchObject({ receipt: { result: "applied", version: 2 } });
  liberarComando();
  liberarPintura();
  await recarga;
  await expect(caixa).toBeChecked();
});

test("informa o risco de e-mail pendente e permite dispensar o aviso", async ({ page, app }) => {
  await app.abrir();
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await expect(aviso).toContainText("esquecer a senha");
  await aviso.getByRole("button", { name: "Dispensar aviso" }).click();
  await expect(aviso).toBeHidden();
  await page.getByRole("link", { name: "Minha conta" }).click();
  await expect(page.getByRole("region", { name: "E-mail não confirmado" })).toBeVisible();
});

test("o aviso de e-mail segue a margem dos blocos, com altura contida", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A geometria é a mesma nas duas cascas.");
  await app.abrir();
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await expect(aviso).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // A foto e a névoa não recebem clique: aqui recebem, para mostrar se cobrem o aviso.
  await page.addStyleTag({
    content: ".painel-foto, .painel-cabecalho::before { pointer-events: auto !important }",
  });
  for (const [largura, teto] of [
    [1440, 150],
    [768, 230],
    [320, 290],
  ] as const) {
    await page.setViewportSize({ width: largura, height: 900 });
    const medida = await aviso.evaluate((elemento) => {
      const blocos = document.querySelector(".painel-blocos");
      const cabecalho = document.querySelector(".painel-cabecalho");
      const painel = blocos?.parentElement;
      if (!blocos || !cabecalho || !painel) throw new Error("Painel ausente.");
      // A capa escolhida é mais alta que a foto padrão: é o pior caso.
      cabecalho.classList.add("painel-cabecalho--capa");
      window.scrollTo(0, 0);
      const caixa = elemento.getBoundingClientRect();
      const borda = painel.getBoundingClientRect();
      const coberto = !elemento.contains(
        document.elementFromPoint(caixa.left + caixa.width / 2, caixa.top + 2),
      );
      cabecalho.classList.remove("painel-cabecalho--capa");
      return {
        esquerda: caixa.left - borda.left - Number.parseFloat(getComputedStyle(painel).paddingLeft),
        direita:
          borda.right - caixa.right - Number.parseFloat(getComputedStyle(painel).paddingRight),
        altura: caixa.height,
        vao: blocos.getBoundingClientRect().top - caixa.bottom,
        sobra: Math.max(
          ...[...elemento.querySelectorAll("*")].map(
            (filho) => filho.getBoundingClientRect().right - caixa.right,
          ),
        ),
        coberto,
      };
    });
    const onde = `${largura} px ${JSON.stringify(medida)}`;
    expect(Math.abs(medida.esquerda), onde).toBeLessThanOrEqual(1);
    expect(Math.abs(medida.direita), onde).toBeLessThanOrEqual(1);
    expect(medida.altura, onde).toBeLessThanOrEqual(teto);
    expect(medida.vao, onde).toBeLessThanOrEqual(18.5);
    expect(medida.sobra, onde).toBeLessThanOrEqual(0);
    expect(medida.coberto, onde).toBe(false);
  }
});

test("o aviso envia o código e mostra a confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.route("**/api/confirmar-email", async (rota) => {
    expect(rota.request().postDataJSON()).toEqual({ codigo: "123456" });
    await rota.fulfill({ status: 200, json: { data: { ok: true } } });
  });
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await aviso.getByLabel("Código de confirmação").fill("123456");
  await aviso.getByRole("button", { name: "Confirmar e-mail" }).click();
  await expect(aviso.getByRole("status")).toHaveText("E-mail confirmado.");
});

test("o link retira o segredo do endereço e espera confirmação explícita", async ({
  page,
  app,
}) => {
  await app.abrir();
  let chamadas = 0;
  await page.route("**/api/confirmar-email", async (rota) => {
    chamadas++;
    await rota.fulfill({ status: 200, json: { data: { ok: true } } });
  });
  await page.goto(`/confirmar-email#${"a".repeat(43)}`);
  await expect(page).toHaveURL(/\/confirmar-email$/);
  expect(chamadas).toBe(0);
  await page.getByRole("button", { name: "Confirmar e-mail" }).click();
  await expect(page.getByRole("status")).toHaveText("E-mail confirmado.");
  expect(chamadas).toBe(1);
  expect(JSON.stringify(await page.evaluate(() => history.state))).not.toContain("a".repeat(43));
  await page.goBack();
  await page.goForward();
  await expect(page).toHaveURL(/\/confirmar-email$/);
  expect(JSON.stringify(await page.evaluate(() => history.state))).not.toContain("a".repeat(43));
});

test("conta separada com troca pendente oferece o código e reenvio", async ({ page, casca }) => {
  test.skip(casca !== "memoria", "O estado separado é sintético na casca em memória.");
  await page.goto("/?fuso=UTC&contaSeparada=1");
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await expect(aviso.getByLabel("Código de confirmação")).toBeVisible();
  await expect(aviso.getByRole("button", { name: "Reenviar código" })).toBeVisible();
});

test("link de confirmação substituído usa o novo fragmento e o retira do endereço", async ({
  page,
  app,
}) => {
  await app.abrir();
  const provas: string[] = [];
  await page.route("**/api/confirmar-email", async (rota) => {
    provas.push(rota.request().postDataJSON().token);
    await rota.fulfill({ status: 200, json: { data: { ok: true } } });
  });
  await page.goto(`/confirmar-email#${"a".repeat(43)}`);
  await expect(page).toHaveURL(/\/confirmar-email$/);
  await page.evaluate(() => {
    location.hash = "b".repeat(43);
  });
  await expect(page).toHaveURL(/\/confirmar-email$/);
  await page.getByRole("button", { name: "Confirmar e-mail" }).click();
  await expect(page.getByRole("status")).toHaveText("E-mail confirmado.");
  expect(provas).toEqual(["b".repeat(43)]);
});

test("recuperação substitui o fragmento antes de iniciar outra conta", async ({ page, app }) => {
  await app.abrir();
  const provas: string[] = [];
  await page.route("**/api/comecar-outra-conta", async (rota) => {
    provas.push(rota.request().postDataJSON().token);
    await rota.fulfill({ status: 400, json: { error: { message: "Link sintético recusado." } } });
  });
  await page.goto(`/recuperar-conta#${"a".repeat(43)}`);
  await expect(page).toHaveURL(/\/recuperar-conta$/);
  await page.evaluate(() => {
    location.hash = "b".repeat(43);
  });
  await expect(page).toHaveURL(/\/recuperar-conta$/);
  await page.getByRole("button", { name: "Não reconheço esta conta" }).click();
  await page.getByLabel("Nome", { exact: true }).fill("Pessoa sintética");
  await page.getByLabel("Senha", { exact: true }).fill("outra-trilha-sintetica");
  const aceite = page.getByRole("checkbox", {
    name: "Li e aceito os termos de uso e a política de privacidade.",
  });
  await expect(aceite).not.toBeChecked();
  await aceite.check();
  await page.getByRole("button", { name: "Criar outra conta" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Link sintético recusado.");
  expect(provas).toEqual(["b".repeat(43)]);
});

test("falha após iniciar outra conta orienta a entrar com a senha escolhida", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A página pública pertence à casca web.");
  await app.abrir();
  await page.route("**/api/comecar-outra-conta", (rota) =>
    rota.fulfill({
      status: 503,
      json: {
        error: {
          code: "indisponivel",
          message:
            "Não foi possível concluir. Tente entrar com o endereço e a senha que escolheu; se não conseguir, tente o cadastro com os mesmos dados.",
        },
      },
    }),
  );
  await page.goto(`/recuperar-conta#${"a".repeat(43)}`);
  await page.getByRole("button", { name: "Não reconheço esta conta" }).click();
  await page.getByLabel("Nome", { exact: true }).fill("Pessoa sintética");
  await page.getByLabel("Senha", { exact: true }).fill("outra-trilha-sintetica");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Criar outra conta" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "entrar com o endereço e a senha que escolheu",
  );
});
