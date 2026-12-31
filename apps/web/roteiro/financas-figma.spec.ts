import { expect, test } from "./casca.ts";

test("resumo mostra fatura mesmo sem cartão e preserva a privacidade", async ({
  app,
  page,
  casca,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  const resumo = page.getByRole("region", { name: "Resumo do mês" });
  await expect(resumo.getByRole("heading", { name: "Fatura do cartão" })).toBeVisible();
  await expect(resumo.getByRole("heading", { name: "Saldo após a fatura" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^A pagar em / })).toBeVisible();
  await expect(
    resumo.getByRole("heading", { name: "Fatura do cartão" }).locator(".."),
  ).toContainText("R$ 0,00");
  await expect(
    resumo.getByRole("heading", { name: "Saldo após a fatura" }).locator(".."),
  ).toContainText("Sem saldo");
  const valores = resumo.locator(".financas-grande");
  await expect(valores).toHaveCount(1);
  for (const valor of await valores.all()) await expect(valor).toHaveCSS("margin-bottom", "0px");
  // A V4 troca a faixa baixa de cinco números iguais por um saldo e totais de apoio.
  await expect(resumo.getByRole("heading", { name: "Entradas" })).toBeVisible();
  await expect(resumo.getByRole("heading", { name: "Saídas" })).toBeVisible();
  await expect(resumo.getByRole("heading", { name: "No mês" })).toBeVisible();
  const alturas = await resumo.evaluate((bloco) =>
    Array.from(
      bloco.querySelectorAll(
        ".financas-grande, .financas-movimento strong, .financas-fatura > div",
      ),
      (el) => Number.parseFloat(getComputedStyle(el).fontSize),
    ),
  );
  expect(alturas).toHaveLength(6);
  expect(alturas[0]).toBeGreaterThan(Math.max(...alturas.slice(1)));
  if (casca === "next") {
    await resumo.getByRole("button", { name: "Ocultar valores" }).click();
    await expect(resumo.getByRole("button", { name: "Mostrar valores" })).toBeVisible();
    await expect(resumo.getByText("••••••")).toHaveCount(6);
    for (const valor of await valores.all()) await expect(valor).toHaveCSS("margin-bottom", "0px");
    await expect(resumo).not.toContainText("R$");
    await expect(resumo.locator(".financas-historico")).toHaveCount(0);
  }
});

test("a conta nova mostra o mês no vencimento e o botão cabe em 320", async ({
  app,
  page,
  casca,
}) => {
  test.skip(casca !== "next", "O registro precisa do serviço autenticado.");
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  await page.getByRole("button", { name: "Nova conta", exact: true }).click();
  const conta = page.getByRole("dialog", { name: "Adicionar conta" });
  await expect(conta.getByLabel(/^Vencimento em /)).toBeVisible();
  await conta.getByLabel("Nome da conta").fill("Conta sintética");
  await conta.getByLabel("Valor em R$").fill("148,00");
  const hoje = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  await conta.getByLabel(/^Vencimento em /).fill(hoje);
  await conta.getByRole("button", { name: "Salvar conta" }).click();
  await expect(conta).toBeHidden();
  await expect(page.getByRole("button", { name: "Ver mês" })).toHaveCount(0);
  await page
    .getByRole("button", { name: /Conta sintética/ })
    .first()
    .click();
  const detalhe = page.getByRole("dialog", { name: "Conta sintética" });
  await expect(detalhe).toBeVisible();
  const pagamento = detalhe.getByRole("button", { name: "Registrar pagamento" });
  await expect(pagamento).toBeVisible();
  const quebra = await pagamento.evaluate((botao) => {
    const faixa = document.createRange();
    faixa.selectNodeContents(botao);
    return faixa.getClientRects().length;
  });
  expect(quebra).toBe(1);
});

test("cabeçalho cabe em 320 com espaço para o sino da casca", async ({ app, page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  const direita = await page.locator(".financas-cabecalho").evaluate((cabecalho) => {
    const lugar = cabecalho.querySelector(".financas-cabecalho-acoes");
    if (!lugar) throw new Error("Ações do cabeçalho ausentes.");
    const sino = document.createElement("span");
    sino.style.width = "40px";
    sino.style.height = "40px";
    sino.style.flex = "0 0 40px";
    lugar.prepend(sino);
    return Math.max(
      cabecalho.getBoundingClientRect().right,
      ...Array.from(cabecalho.querySelectorAll("*")).map(
        (item) => item.getBoundingClientRect().right,
      ),
    );
  });
  expect(direita).toBeLessThanOrEqual(320);
});

test("resumo usa a fatura real e o saldo depois dela", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "O cartão precisa do serviço autenticado.");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("2350,00");
  await banco.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(banco).toBeHidden();
  const criar = page.locator("details.financas-criar");
  await criar.locator("summary").click();
  await criar.getByRole("button", { name: "Cartão", exact: true }).click();
  const cartao = page.getByRole("dialog", { name: "Adicionar cartão" });
  await cartao.getByLabel("Nome do cartão").fill("Cartão sintético");
  await cartao.getByLabel("Dia do fechamento").selectOption("10");
  await cartao.getByLabel("Dia do vencimento").selectOption("20");
  await cartao.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(cartao).toBeHidden();
  await criar.locator("summary").click();
  await criar.getByRole("button", { name: "Compra no cartão", exact: true }).click();
  const compra = page.getByRole("dialog", { name: "Compra no cartão" });
  await compra.getByLabel("Descrição").fill("Compra sintética");
  await compra.getByLabel("Valor total em R$").fill("360,00");
  await compra.getByLabel("Número de parcelas").fill("1");
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data;
  await compra.getByLabel("Data da compra").fill(hoje);
  await compra.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(compra).toBeHidden();
  const resumo = page.getByRole("region", { name: "Resumo do mês" });
  await expect(
    resumo.getByRole("heading", { name: "Fatura do cartão" }).locator(".."),
  ).toContainText("R$ 360,00");
  await expect(
    resumo.getByRole("heading", { name: "Saldo após a fatura" }).locator(".."),
  ).toContainText("R$ 1.990,00");
});

test("compara gastos da semana atual e anterior e mostra o mês", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "Os lançamentos precisam do serviço autenticado.");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data as { hoje: string };
  const anterior = new Date(`${hoje}T12:00:00Z`);
  anterior.setUTCDate(anterior.getUTCDate() - 7);
  for (const [dia, descricao, valor] of [
    [hoje, "Gasto sintético atual", "50,00"],
    [anterior.toISOString().slice(0, 10), "Gasto sintético anterior", "30,00"],
  ] as const) {
    await page.getByRole("button", { name: "Novo lançamento", exact: true }).click();
    const janela = page.getByRole("dialog", { name: "Novo lançamento" });
    await janela.getByLabel("Descrição").fill(descricao);
    await janela.getByLabel("Valor em R$").fill(valor);
    await janela.getByLabel("Dia", { exact: true }).fill(dia);
    await janela.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(janela).toBeHidden();
  }
  const gastos = page.locator(".gastos");
  await expect(gastos.locator(".gastos-barras .gastos-atual").first()).toBeVisible();
  await gastos.getByRole("button", { name: "Semana", exact: true }).click();
  await expect(gastos.locator(".gastos-barras .gastos-atual").first()).toBeVisible();
  await expect(gastos.locator(".gastos-barras .gastos-anterior").first()).toBeVisible();
  await expect(gastos).toContainText("Período anterior");
});

test("o cabeçalho de Contas usa ícones em linha e conserva a navegação por mês", async ({
  app,
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  const contas = page.locator(".financas-do-mes");
  // O bloco também traz "Previsão de <mês>".
  const titulo = contas.getByRole("heading", { name: /^A pagar em / });
  const anterior = contas.getByRole("button", { name: "Mês anterior", exact: true });
  const seguinte = contas.getByRole("button", { name: "Mês seguinte", exact: true });
  const adicionar = contas.getByRole("button", { name: "Adicionar conta a pagar", exact: true });
  await expect(titulo).toBeVisible();
  const nome = await titulo.innerText();
  const caixas = await Promise.all([
    titulo.boundingBox(),
    anterior.boundingBox(),
    seguinte.boundingBox(),
    adicionar.boundingBox(),
  ]);
  if (caixas.some((caixa) => !caixa)) throw new Error("Cabeçalho incompleto.");
  const [tituloBox, anteriorBox, seguinteBox, adicionarBox] = caixas;
  if (!tituloBox || !anteriorBox || !seguinteBox || !adicionarBox)
    throw new Error("Cabeçalho incompleto.");
  expect(tituloBox.height).toBeLessThanOrEqual(28);
  expect(Math.abs(anteriorBox.y - seguinteBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(seguinteBox.y - adicionarBox.y)).toBeLessThanOrEqual(1);
  expect(adicionarBox.x).toBeGreaterThan(seguinteBox.x);
  await seguinte.click();
  await expect(titulo).not.toHaveText(nome);
  await anterior.click();
  await expect(titulo).toHaveText(nome);
});

test("as colunas de Finanças não deixam vão e as ações de Lançamentos têm espaço", async ({
  app,
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  const gastos = page.locator(".gastos");
  await expect(gastos.getByText("Nenhum gasto neste período.", { exact: false })).toBeVisible();
  const lancamentos = page.locator(".financas-lancamentos");
  const importar = lancamentos.getByRole("button", { name: "Importar extrato", exact: true });
  const novo = page
    .locator(".financas-cabecalho")
    .getByRole("button", { name: "Novo lançamento", exact: true });
  await expect(novo).toBeVisible();
  const [saldoBox, lancamentoBox, importarBox, novoBox] = await Promise.all([
    page.locator(".financas-resumo").boundingBox(),
    lancamentos.boundingBox(),
    importar.boundingBox(),
    novo.boundingBox(),
  ]);
  if (!saldoBox || !lancamentoBox || !importarBox || !novoBox)
    throw new Error("Blocos incompletos.");
  expect(lancamentoBox.y - (saldoBox.y + saldoBox.height)).toBeCloseTo(40, 0);
  expect(importarBox.y - (novoBox.y + novoBox.height)).toBeGreaterThanOrEqual(7);
});

test("os controles de Contas continuam acessíveis sem transbordar em 320", async ({
  app,
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Finanças", exact: true }).click();
  const contas = page.locator(".financas-do-mes");
  const anterior = contas.getByRole("button", { name: "Mês anterior", exact: true });
  const seguinte = contas.getByRole("button", { name: "Mês seguinte", exact: true });
  const adicionar = contas.getByRole("button", { name: "Adicionar conta a pagar", exact: true });
  await expect(anterior).toBeVisible();
  await expect(seguinte).toBeVisible();
  await expect(adicionar).toBeVisible();
  await anterior.focus();
  await expect(anterior).toBeFocused();
  const caixas = await Promise.all([
    anterior.boundingBox(),
    seguinte.boundingBox(),
    adicionar.boundingBox(),
  ]);
  if (caixas.some((caixa) => !caixa)) throw new Error("Controles ausentes.");
  for (const caixa of caixas) {
    if (!caixa) throw new Error("Controle ausente.");
    expect(caixa.x).toBeGreaterThanOrEqual(0);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(320);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("conta em outro mês oferece abrir o mês do vencimento", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "O registro precisa do serviço autenticado.");
  await app.abrir();
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  const hoje: string = (await resposta.json()).data.hoje;
  const data = new Date(`${hoje.slice(0, 7)}-01T12:00:00Z`);
  data.setUTCMonth(data.getUTCMonth() + 1);
  const vencimento = data.toISOString().slice(0, 10);
  const mes = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(data);
  await page.goto("/financas");
  await page.getByRole("button", { name: "Nova conta", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar conta" });
  await janela.getByLabel("Nome da conta").fill("Conta de outro mês");
  await janela.getByLabel("Valor em R$").fill("10,00");
  await janela.getByLabel(/^Vencimento/).fill(vencimento);
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `Conta salva em ${mes}.` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ver mês" }).click();
  await expect(page.getByRole("button", { name: /Conta de outro mês/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver mês" })).toHaveCount(0);
});
