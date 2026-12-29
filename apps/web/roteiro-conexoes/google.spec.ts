import { expect, type Page, test } from "@playwright/test";
import { capturarVariantes } from "../roteiro/capturas.ts";
import { criarConta, entrar, fixarHoraDasConsultas } from "../roteiro/casca.ts";

// Um pedido interceptado ainda no ar quando o teste acaba não pode derrubá-lo.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") {
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await fixarHoraDasConsultas(page.context());
  }
});

const AJUSTES = "/ajustes/conexoes";

async function capturar(page: Page, nome: string) {
  if (process.env.CAPTURAS !== "1" || test.info().project.name !== "claro") return;
  await capturarVariantes(
    page,
    { ticket: "MC09-01", titulo: "Conectar o Google", tela: "conectar-google", estado: nome },
    [1440, 320],
  );
}

async function conceder(page: Page, decisao: "Conceder tudo" | "Conceder só a identidade") {
  await expect(page.getByRole("heading", { name: "Google", exact: true })).toBeVisible();
  const botao = page.getByRole("button", { name: decisao, exact: true });
  await botao.focus();
  await botao.press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === AJUSTES);
}

test("escolhe os calendários do Google, preserva a escolha e confirma a desconexão", async ({
  page,
}) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await conceder(page, "Conceder tudo");

  const linha = page.getByRole("button", { name: /Google · Conta 1/ });
  await expect(linha).toBeFocused();
  await expect(linha).toContainText("Agenda");
  await expect(linha).toContainText("Consultar");
  await expect(linha).toHaveCSS("outline-style", "solid");
  await capturar(page, "linha-com-foco");
  await linha.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(
    detalhe.getByText(/Para voltar a usá-la, desconecte a conta e conecte-a de novo/),
  ).toBeVisible();
  await expect(detalhe.getByRole("button", { name: "Desligar Agenda" })).toBeVisible();
  const primeiro = detalhe.getByRole("checkbox", { name: "Agenda pessoal", exact: true });
  const longo = detalhe.getByRole("checkbox", { name: /Calendário com um nome comprido/ });
  await expect(detalhe.getByText("Nenhum calendário visível.", { exact: true })).toBeVisible();
  await expect(primeiro).not.toBeChecked();
  await expect(longo).not.toBeChecked();
  expect((await primeiro.locator("xpath=ancestor::label").boundingBox())?.height).toBe(54);
  await capturar(page, "nenhum-visivel");

  const recibo = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" && /\/api\/v1\/comandos$/.test(new URL(r.url()).pathname),
  );
  await primeiro.focus();
  await primeiro.press("Space");
  await expect(primeiro).toBeChecked();
  expect((await recibo).status()).toBe(200);
  await expect(primeiro).toBeFocused();
  await capturar(page, "selecionado");

  await detalhe.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(detalhe).not.toBeVisible();
  await expect(linha).toBeFocused();
  await linha.press("Enter");
  await expect(primeiro).toBeChecked();

  await detalhe.getByRole("button", { name: "Reconectar", exact: true }).click();
  await conceder(page, "Conceder tudo");
  await expect(linha).toBeFocused();
  await linha.press("Enter");
  await expect(primeiro).toBeChecked();

  await detalhe.getByRole("button", { name: "Reconectar", exact: true }).click();
  await page.getByLabel("Conta de teste").selectOption("2");
  const retorno = page.waitForResponse(
    (resposta) => new URL(resposta.url()).pathname === "/api/conexoes/google/retorno",
  );
  await conceder(page, "Conceder tudo");
  const resposta = await retorno;
  expect(resposta.status()).toBe(303);
  expect(resposta.headers().location).toContain("resultado=outra_identidade");
  await expect(
    page.getByText("Atenção: Escolha a mesma conta do serviço para reconectar.", { exact: true }),
  ).toBeVisible();
  await expect(linha).toBeFocused();
  await expect(page.getByRole("button", { name: /Google · Conta 2/ })).toHaveCount(0);
  await expect(linha).toHaveCSS("outline-style", "solid");
  await capturar(page, "outra-conta-na-reconexao");
  await linha.press("Enter");
  await expect(primeiro).toBeChecked();

  await page.setViewportSize({ width: 320, height: 740 });
  await longo.focus();
  await expect(longo).toBeFocused();
  expect(await detalhe.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await capturar(page, "estreito");

  await detalhe.getByRole("button", { name: "Desconectar", exact: true }).click();
  const confirmar = page.getByRole("dialog", { name: "Desconectar serviço" });
  await expect(confirmar.getByText(/todos os serviços desta conta Google/)).toBeVisible();
  await expect(confirmar.getByText(/Seus calendários continuam no Google/)).toBeVisible();
  await capturar(page, "confirmacao");
  await confirmar.getByRole("button", { name: "Confirmar desconexão" }).click();
  await expect(confirmar).not.toBeVisible();
});

test("conecta só a identidade quando a pessoa recusa a Agenda", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await conceder(page, "Conceder só a identidade");
  const linha = page.getByRole("button", { name: /Google · Conta 1/ });
  await expect(linha).toContainText("Conectado em parte");
  await linha.click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(detalhe.getByText("Falta permitir a consulta da agenda.")).toBeVisible();
  // Aqui faltam duas: a frase não pode mandar marcar uma só.
  await expect(
    detalhe.getByText("Reconecte e marque na tela do Google o que falta."),
  ).toBeVisible();
  await expect(detalhe.getByRole("button", { name: "Reconectar" })).toBeVisible();
  await expect(detalhe.getByRole("heading", { name: "Calendários visíveis" })).toHaveCount(0);
  await capturar(page, "agenda-recusada");
});

test("distingue a lista vazia de uma lista em que nada foi marcado", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByLabel("Conta de teste").selectOption("2");
  await conceder(page, "Conceder tudo");

  await page.getByRole("button", { name: /Google · Conta 2/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(detalhe.getByText("Nenhum calendário nesta conta.", { exact: true })).toBeVisible();
  await expect(detalhe.getByText("Nenhum calendário visível.", { exact: true })).toHaveCount(0);
  await capturar(page, "sem-calendarios");
});

test("escolhe os calendários do Google e foca o alerta de gravação com a caixa à vista", async ({
  page,
}) => {
  const tamanhoInicial = page.viewportSize() ?? { width: 1440, height: 900 };
  await page.setViewportSize({ width: 320, height: 740 });
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await conceder(page, "Conceder tudo");

  await page.getByRole("button", { name: /Google · Conta 1/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  const calendario = detalhe.getByRole("checkbox", { name: /Calendário com um nome comprido/ });
  await expect(calendario).toBeVisible();
  await calendario.focus();
  const linha = calendario.locator("xpath=ancestor::li");
  await linha.evaluate((elemento) => elemento.scrollIntoView({ block: "end" }));
  await expect(calendario).toBeInViewport({ ratio: 1 });
  const pedidos: (string | null)[] = [];
  await page.route("**/api/v1/comandos", (rota) => {
    pedidos.push(rota.request().postData());
    return pedidos.length > 1
      ? rota.continue()
      : rota.fulfill({
          status: 503,
          json: { error: { code: "indisponivel", message: "Falha em ensaio." } },
        });
  });
  await calendario.press("Space");
  const alerta = linha.getByRole("alert");
  await expect(alerta).toHaveText("Não foi possível guardar a escolha. Tente de novo.");
  await expect(alerta).toBeInViewport({ ratio: 1 });
  await expect(calendario).toBeInViewport({ ratio: 1 });
  await expect(alerta).toBeFocused();
  await expect(alerta).toHaveCSS("outline-style", "solid");
  await expect(calendario).not.toBeChecked();
  await capturar(page, "falha-de-escolha-320");
  await page.setViewportSize(tamanhoInicial);
  await expect(alerta).toBeInViewport({ ratio: 1 });
  await expect(calendario).toBeInViewport({ ratio: 1 });
  await expect(alerta).toBeFocused();
  await capturar(page, "falha-de-escolha");
  await page.keyboard.press("Shift+Tab");
  await expect(calendario).toBeFocused();
  await page.keyboard.press("Space");
  await expect.poll(() => pedidos.length).toBe(2);
  expect(pedidos[1]).toBe(pedidos[0]);
  await expect(calendario).toBeChecked();
  await expect(alerta).toHaveCount(0);
});

test("depois de permitir a Agenda aguarda a lista e a relê automaticamente", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await conceder(page, "Conceder tudo");
  const linha = page.getByRole("button", { name: /Google · Conta 1/ });
  await linha.click();
  let detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(detalhe.getByRole("checkbox", { name: "Agenda pessoal" })).toBeVisible();
  await detalhe.getByRole("button", { name: "Reconectar" }).click();
  await conceder(page, "Conceder só a identidade");
  await linha.click();
  detalhe = page.getByRole("dialog", { name: "Google" });
  await detalhe.getByRole("button", { name: "Reconectar" }).click();
  let buscando = true;
  let leituras = 0;
  await page.route("**/api/v1/consultas/contasConectadas", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    if (buscando) {
      for (const conexao of corpo.data.conexoes) conexao.atualizadaEm = null;
    }
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route("**/api/v1/consultas/calendariosDoGoogle**", async (rota) => {
    leituras += 1;
    await rota.continue();
  });
  await conceder(page, "Conceder tudo");
  await linha.click();
  detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(detalhe.getByText("Nenhum calendário nesta conta.")).toHaveCount(0);
  await expect(detalhe.getByText(/buscando calendários/i)).toBeVisible();
  buscando = false;
  await expect(detalhe.getByRole("checkbox", { name: "Agenda pessoal" })).toBeVisible();
  expect(leituras).toBeGreaterThan(0);
});

test("permite três contas Google e explica a recusa da quarta", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  for (const numero of ["1", "2", "3"]) {
    await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
    await page.getByLabel("Conta de teste").selectOption(numero);
    await conceder(page, "Conceder tudo");
    await expect(
      page.getByRole("button", { name: new RegExp(`Google · Conta ${numero}`) }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  const seletor = page.getByRole("dialog", { name: "Conectar serviço" });
  await seletor.getByRole("button", { name: "Google", exact: true }).click();
  await expect(seletor.getByRole("alert")).toContainText("três contas Google");
  await seletor.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByRole("button", { name: /Google · Conta [123]/ })).toHaveCount(3);
});

test("mostra o carregamento e o atraso da agenda em texto", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await conceder(page, "Conceder tudo");
  let atrasada = false;
  await page.route("**/api/v1/consultas/calendariosDoGoogle**", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.data = corpo.data.map((calendario: object) => ({
      ...calendario,
      visible: true,
      carregando: !atrasada,
      atrasadaDesde: atrasada ? "2026-10-01T12:00:00.000Z" : null,
    }));
    await rota.fulfill({ response: resposta, json: corpo });
  });
  const linha = page.getByRole("button", { name: /Google · Conta 1/ });
  await linha.click();
  let detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(detalhe.getByText("Carregando a agenda").first()).toBeVisible();
  await detalhe.getByRole("button", { name: "Voltar", exact: true }).click();
  atrasada = true;
  await linha.click();
  detalhe = page.getByRole("dialog", { name: "Google" });
  await expect(detalhe.getByText(/A agenda está atrasada desde/).first()).toBeVisible();
});
