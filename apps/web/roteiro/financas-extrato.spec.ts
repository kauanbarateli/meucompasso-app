/** Importar extrato: conferência sem escrita e confirmação indisponível. */
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A conferência precisa do serviço autenticado.");

test("mostra linhas válidas e erro, sem permitir confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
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
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  await expect(janela.getByText("Compra sintética")).toBeVisible();
  await expect(janela.getByText(/linha 3/i)).toBeVisible();
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
  await capturarVariantes(
    page,
    { ticket: "MC20-01", titulo: "Prévia do extrato", tela: "extrato", estado: "previa-com-erros" },
    [1440, 768, 320],
  );
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();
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

test("OFX abre a mesma prévia, explica a identidade e mantém a confirmação indisponível", async ({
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
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeDisabled();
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
