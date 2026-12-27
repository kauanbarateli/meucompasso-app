/** Importar e reverter extratos nas duas cascas de navegador do serviço. */
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A conferência precisa do serviço autenticado.");

test("CSV com erro: confirma, reconhece repetição e desfaz", async ({ page, app }) => {
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  const mes = page.locator('.financas-cabecalho p:not([aria-hidden="true"])');
  await expect(mes).toHaveText(/\S/);
  const mesDoResumo = await mes.textContent();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await capturarVariantes(
    page,
    { ticket: "MC20-01", titulo: "Prévia do extrato", tela: "extrato", estado: "escolher-arquivo" },
    [1440, 768, 320],
  );
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n31/02/2026;Inválida;-2,00\n",
    ),
  });
  await capturarVariantes(
    page,
    { ticket: "MC20-01", titulo: "Prévia do extrato", tela: "extrato", estado: "mapa-de-colunas" },
    [1440, 768, 320],
  );
  let pedidos = 0;
  let respostas = 0;
  let statusDaResposta: number | null = null;
  let falhas = 0;
  page.on("request", (pedido) => {
    if (new URL(pedido.url()).pathname === "/api/v1/extratos/previa") pedidos++;
  });
  page.on("response", (resposta) => {
    if (new URL(resposta.url()).pathname === "/api/v1/extratos/previa") {
      respostas++;
      statusDaResposta = resposta.status();
    }
  });
  page.on("requestfailed", (pedido) => {
    if (new URL(pedido.url()).pathname === "/api/v1/extratos/previa") falhas++;
  });
  const verPrevia = janela.getByRole("button", { name: "Ver prévia" });
  await verPrevia.evaluate((botao) => {
    botao.addEventListener(
      "click",
      () => {
        document.documentElement.dataset.cliqueDaPrevia = "sim";
      },
      { once: true },
    );
  });
  try {
    await verPrevia.click();
    await expect(janela.getByText(`${mesDoResumo} · CSV`, { exact: true })).toBeVisible();
  } catch (falha) {
    const estado = await page.evaluate(() => {
      const elemento = Array.from(document.querySelectorAll("dialog[open]")).find((dialogo) =>
        dialogo.textContent?.includes("Importar extrato"),
      );
      const arquivo = elemento?.querySelector<HTMLInputElement>('input[type="file"]');
      const conta = Array.from(elemento?.querySelectorAll<HTMLSelectElement>("select") ?? []).find(
        (selecao) => selecao.id.endsWith("-conta"),
      );
      return {
        janelaAberta: Boolean(elemento),
        clicou: document.documentElement.dataset.cliqueDaPrevia === "sim",
        arquivoSelecionado: Boolean(arquivo?.files?.length),
        contaSelecionada: Boolean(conta?.value),
        alertas: Array.from(
          elemento?.querySelectorAll('[role="alert"]') ?? [],
          (alerta) => alerta.textContent,
        ),
        conferindo: elemento?.textContent?.includes("Conferindo…") ?? false,
      };
    });
    console.log(
      JSON.stringify({
        medida: "extrato-previa-queda",
        ...estado,
        pedidos,
        respostas,
        statusDaResposta,
        falhas,
      }),
    );
    throw falha;
  }
  await expect(janela.getByText("Compra sintética")).toBeVisible();
  await expect(janela.getByText(/linha 3/i)).toBeVisible();
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeEnabled();
  await capturarVariantes(
    page,
    { ticket: "MC20-01", titulo: "Prévia do extrato", tela: "extrato", estado: "previa-com-erros" },
    [1440, 768, 320],
  );
  await janela.getByRole("button", { name: "Confirmar importação" }).click();
  await expect(janela.getByText("Importação concluída.")).toBeVisible();
  await expect(janela.getByText(/1 gravados.*1 com erro/)).toBeVisible();
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n31/02/2026;Inválida;-2,00\n",
    ),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByText("Já importada")).toBeVisible();
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
  await janela.getByRole("button", { name: "Desfazer importação", exact: true }).click();
  await expect(janela.getByText(/Desfazer esta importação/)).toBeVisible();
  await janela.getByRole("button", { name: "Confirmar desfazer importação" }).click();
  await expect(janela.getByText("Importação desfeita.")).toBeVisible();
  await expect(janela.getByText(/1 linhas desfeitas ou desvinculadas/)).toBeVisible();
});

test("prepara a prévia vazia, valores ocultos e falhas de acesso", async ({ page, app }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  const dados = { ticket: "MC20-01", titulo: "Prévia do extrato", tela: "extrato" } as const;
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Conta sintética");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  const arquivo = {
    name: "sintetico.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n"),
  };
  await janela.getByLabel("Arquivo do extrato").setInputFiles(arquivo);
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByText("O arquivo não tem lançamentos.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "vazio" }, [1440, 768, 320]);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Ocultar valores" }).click();
  await expect(page.getByRole("button", { name: "Mostrar valores" })).toBeVisible();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  await expect(janela.getByText("Valores ocultos")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "valores-ocultos" }, [1440, 768, 320]);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Mostrar valores" }).click();
  await expect(page.getByRole("button", { name: "Ocultar valores" })).toBeVisible();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  await page.route("**/api/v1/extratos/previa", (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await janela.getByLabel("Arquivo do extrato").setInputFiles(arquivo);
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(
    janela.getByText("Este acesso não permite conferir o extrato desta conta."),
  ).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
  await page.unroute("**/api/v1/extratos/previa");
  await page.route("**/api/v1/extratos/previa", (rota) => rota.abort("internetdisconnected"));
  await page.context().setOffline(true);
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(
    janela.getByText("Sem conexão para conferir. Tente novamente quando voltar."),
  ).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-conexao" }, [1440, 768, 320]);
  await page.context().setOffline(false);
});

test("OFX abre a prévia, confirma a identidade e importa", async ({ page, app }) => {
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  const arquivo = `<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF><BANKACCTFROM><BANKID>001</BANKID><ACCTID>007</ACCTID></BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20260316235900[-3:BRT]</DTPOSTED><TRNAMT>-3.00</TRNAMT><FITID>sintetico</FITID><NAME>Café sintético</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.ofx",
    mimeType: "application/x-ofx",
    buffer: Buffer.from(arquivo),
  });
  await expect(janela.getByLabel("Formato do arquivo")).toHaveValue("ofx");
  await expect(janela.getByLabel("Coluna da data")).toHaveCount(0);
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByText("Café sintético")).toBeVisible();
  await expect(janela.getByText(/identidade deste OFX ainda não foi confirmada/i)).toBeVisible();
  await janela.getByRole("button", { name: "Confirmar importação" }).click();
  await expect(janela.getByText("Importação concluída.")).toBeVisible();
  await expect(janela.getByText(/1 gravados/)).toBeVisible();
});

test("mostra aviso de identidade divergente antes de qualquer confirmação", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.route("**/api/v1/extratos/previa", (rota) =>
    rota.fulfill({
      status: 200,
      json: {
        data: {
          oculto: false,
          versaoDaPreferencia: 1,
          codificacao: "utf8",
          separador: null,
          identidadeConta: "divergente",
          linhas: [],
        },
      },
    }),
  );
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.ofx",
    mimeType: "application/x-ofx",
    buffer: Buffer.from("OFX sintético"),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByRole("alert")).toContainText(
    "não corresponde à identidade antes confirmada",
  );
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
});

test("explica quando o OFX não está em real", async ({ page, app }) => {
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  const arquivo = `<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD</CURDEF><BANKACCTFROM><BANKID>001</BANKID><ACCTID>007</ACCTID></BANKACCTFROM><BANKTRANLIST></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.ofx",
    mimeType: "application/x-ofx",
    buffer: Buffer.from(arquivo),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByRole("alert")).toContainText("real brasileiro (BRL)");
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
});

test("conta em aberto exige escolha explícita, acessível em tela estreita e Grafite", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  const menu = page.locator("details.financas-criar");
  await menu.locator("summary").click();
  await menu.getByRole("button", { name: "Conta a pagar", exact: true }).click();
  const conta = page.getByRole("dialog", { name: "Adicionar conta" });
  await conta.getByLabel("Nome da conta").fill("Energia sintética");
  await conta.getByLabel("Valor em R$").fill("3,00");
  await conta.getByLabel("Vencimento").fill("2026-03-16");
  await conta.getByRole("button", { name: "Salvar conta" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "conta.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n16/03/2026;Energia sintética;-3,00\n"),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByText("Falta 1 escolha de vínculo.")).toBeVisible();
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
  const escolha = janela.getByLabel("O que fazer com a linha 2");
  await escolha.focus();
  await expect(escolha.locator("option", { hasText: "Energia sintética" })).toBeEnabled();
  const valorDaOpcao = await escolha
    .locator("option", { hasText: "Energia sintética" })
    .getAttribute("value");
  if (!valorDaOpcao) throw new Error("Opção da conta sintética ausente.");
  await escolha.selectOption(valorDaOpcao);
  await janela.getByRole("button", { name: "Confirmar importação" }).focus();
  await page.keyboard.press("Enter");
  await expect(janela.getByText("Importação concluída.")).toBeVisible();
  await expect(janela.getByText(/1 vinculados/)).toBeVisible();
});

test("resposta perdida é conferida na lista sem duplicar o lote", async ({ page, app }) => {
  await app.abrir();
  const resposta = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "criarContaBancaria",
      operation_id: crypto.randomUUID(),
      entity_id: crypto.randomUUID(),
      observed_version: null,
      after: null,
      created_at: new Date().toISOString(),
      changes: {
        name: { next: "Conta sintética" },
        kind: { next: "corrente" },
        initial_cents: { next: 0 },
      },
    },
  });
  expect((await resposta.json()).receipt.result).toBe("applied");
  await page.goto("/financas");
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "perdida.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n16/03/2026;Papel sintético;-3,00\n"),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await app.perderProximaResposta();
  await janela.getByRole("button", { name: "Confirmar importação" }).click();
  await expect(janela.getByText("A resposta se perdeu, mas a importação entrou.")).toBeVisible();
  await expect(janela.getByText(/1 gravados/)).toHaveCount(1);
  await expect(
    janela.getByRole("button", { name: "Desfazer importação", exact: true }),
  ).toHaveCount(1);
});

test("envio em andamento impede fechar e outro clique", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Conta sintética");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "ocupado.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n"),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const soltar = await app.segurarEnvio();
  await janela.getByRole("button", { name: "Confirmar importação" }).click();
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(janela).toBeVisible();
  await soltar();
  await expect(janela.getByText("Importação concluída.")).toBeVisible();
  await expect(janela.getByText(/1 gravados/)).toHaveCount(1);
});

test("distingue transferência e conta paga sem banco antes de vincular", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  const comando = async (
    command: string,
    id: string,
    valores: Record<string, unknown>,
    version: number | null = null,
  ) => {
    const vistos: Record<string, unknown> = {
      paid_on: null,
      amount_cents: 500,
      account_id: null,
      category: null,
    };
    const changes = Object.fromEntries(
      Object.entries(valores).map(([campo, next]) => [
        campo,
        version === null ? { next } : { seen: vistos[campo], next },
      ]),
    );
    const resposta = await page.request.post("/api/v1/comandos", {
      headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
      data: {
        contract: "sync/v1",
        command,
        operation_id: crypto.randomUUID(),
        entity_id: id,
        observed_version: version,
        after: null,
        created_at: new Date().toISOString(),
        changes,
      },
    });
    expect((await resposta.json()).receipt.result).toBe("applied");
  };
  const corrente = crypto.randomUUID();
  const poupanca = crypto.randomUUID();
  const conta = crypto.randomUUID();
  await comando("criarContaBancaria", corrente, {
    name: "Corrente sintética",
    kind: "corrente",
    initial_cents: 0,
  });
  await comando("criarContaBancaria", poupanca, {
    name: "Poupança sintética",
    kind: "poupanca",
    initial_cents: 0,
  });
  await comando("criarLancamento", crypto.randomUUID(), {
    kind: "transferencia",
    amount_cents: 300,
    occurred_on: "2026-03-16",
    description: "Transferência sintética",
    category: null,
    account_id: corrente,
    destination_id: poupanca,
  });
  await comando("criarContaAPagar", conta, {
    name: "Conta paga sintética",
    amount_cents: 500,
    due_on: "2026-03-10",
    alert_time: null,
  });
  await comando(
    "pagarConta",
    conta,
    { paid_on: "2026-03-10", amount_cents: 500, account_id: null, category: null },
    1,
  );
  await page.reload();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Conta bancária").selectOption(corrente);
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "vinculos.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Data;Descrição;Valor\n16/03/2026;Transferência sintética;-3,00\n10/03/2026;Conta paga sintética;-5,00\n",
    ),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const transferencia = janela.getByLabel("O que fazer com a linha 2");
  await transferencia.focus();
  const opcaoTransferencia = transferencia.locator("option", {
    hasText: "Transferência sintética",
  });
  await expect(opcaoTransferencia).toBeEnabled();
  await expect(opcaoTransferencia).toContainText("Corrente sintética");
  const idDaTransferencia = await opcaoTransferencia.getAttribute("value");
  if (!idDaTransferencia) throw new Error("Transferência sintética ausente.");
  await transferencia.selectOption(idDaTransferencia);
  const paga = janela.getByLabel("O que fazer com a linha 3");
  await paga.focus();
  const opcaoPaga = paga.locator("option", { hasText: "Conta paga sintética" });
  await expect(opcaoPaga).toBeEnabled();
  await expect(opcaoPaga).toContainText("será associada");
  await expect(opcaoPaga).toContainText("Corrente sintética");
  const idDaConta = await opcaoPaga.getAttribute("value");
  if (!idDaConta) throw new Error("Conta sintética ausente.");
  await paga.selectOption(idDaConta);
  await janela.getByRole("button", { name: "Confirmar importação" }).click();
  await expect(janela.getByText("Importação concluída.")).toBeVisible();
  await expect(janela.getByText(/2 vinculados/)).toBeVisible();
});

test("outra compra igual oferece vínculo com o lançamento já importado", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Corrente sintética");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar" }).click();
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  const arquivo = (descricao: string) => ({
    name: "compra.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`Data;Descrição;Valor\n16/03/2026;${descricao};-3,00\n`),
  });
  await janela.getByLabel("Arquivo do extrato").setInputFiles(arquivo("Compra sintética A"));
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await janela.getByRole("button", { name: "Confirmar importação" }).click();
  await expect(janela.getByText("Importação concluída.")).toBeVisible();
  await janela.getByLabel("Arquivo do extrato").setInputFiles(arquivo("Compra sintética B"));
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const escolha = janela.getByLabel("O que fazer com a linha 2");
  await escolha.focus();
  const anterior = escolha.locator("option", { hasText: "Compra sintética A" });
  await expect(anterior).toBeEnabled();
  await expect(anterior).toContainText(/já importad/i);
  await expect(anterior).toContainText("Corrente sintética");
});

test("a conta que chega depois da abertura é usada para conferir o extrato", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const banco = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await banco.getByLabel("Nome da conta bancária").fill("Conta sintética tardia");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  let liberar = () => {};
  let pedidos = 0;
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/extratoDoMes**", async (rota) => {
    pedidos++;
    await espera;
    await rota.continue().catch(() => {});
  });
  try {
    await banco.getByRole("button", { name: "Salvar" }).click();
    await expect(banco).toBeHidden();
    await expect.poll(() => pedidos).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Importar extrato" }).click();
    const janela = page.getByRole("dialog", { name: "Importar extrato" });
    await expect(
      janela.getByText("Adicione uma conta bancária para conferir um extrato."),
    ).toBeVisible();
    liberar();
    const conta = janela.getByLabel("Conta bancária");
    await expect(conta).toHaveValue(/.+/);
    await janela.getByLabel("Arquivo do extrato").setInputFiles({
      name: "tardio.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n"),
    });
    await janela.getByRole("button", { name: "Ver prévia" }).click();
    await expect(janela.getByText("Compra sintética")).toBeVisible();
    await expect(janela.getByRole("alert")).toHaveCount(0);
  } finally {
    liberar();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("o lugar reservado ao mês não aparece ao leitor de tela enquanto carrega", async ({
  page,
  app,
}) => {
  await app.abrir();
  let liberar = () => {};
  let pedidos = 0;
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/contasDoMes**", async (rota) => {
    pedidos++;
    await espera;
    await rota.continue().catch(() => {});
  });
  try {
    await page.goto("/financas");
    await expect.poll(() => pedidos).toBeGreaterThan(0);
    const mes = page.locator(".financas-cabecalho p");
    await expect(mes).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator('.financas-cabecalho p:not([aria-hidden="true"])')).toHaveCount(0);
    liberar();
    await expect(mes).not.toHaveAttribute("aria-hidden", "true");
    await expect(mes).toHaveText(/\S/);
  } finally {
    liberar();
    await page.unrouteAll({ behavior: "wait" });
  }
});
