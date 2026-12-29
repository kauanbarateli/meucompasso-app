/** A prévia sintética exercita os cinco tipos anunciados para a tela de extrato. */
import { abrirDestino } from "./abrir-destino.ts";
import { expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "memoria", "A prévia vem do simulador em memória.");

test("identifica os cinco vínculos e explica a conta paga sem banco", async ({ page, app }) => {
  await app.abrir();
  await page.evaluate(() => {
    const account_id = "00000000-0000-4000-8000-000000000001";
    const origens = ["conta_em_aberto", "conta_paga", "lancamento", "transferencia", "importado"];
    window.memoria.importacoesDoExtrato = {
      oculto: false,
      versaoDaPreferencia: 1,
      formato: null,
      lotes: [
        {
          id: "00000000-0000-4000-8000-000000000011",
          version: 2,
          criadoEm: "2026-03-16T12:00:00Z",
          revertido: true,
          gravados: 3,
          vinculados: 0,
          baixas: 0,
          conhecidos: 0,
          erros: 0,
          ignorados: 0,
          desfeitos: 0,
          mantidos: ["alterado", "fatura", "outro_extrato"].map((motivo, indice) => ({
            linha: indice + 1,
            dia: "2026-03-16",
            descricao: `Mantido ${indice + 1}`,
            centavos: -300,
            motivo,
          })),
        },
      ],
    };
    window.memoria.previaDoExtrato = {
      oculto: false,
      versaoDaPreferencia: 1,
      codificacao: "utf8",
      separador: ";",
      linhas: [
        {
          linha: 2,
          situacao: "possivel_vinculo",
          dia: "2026-03-16",
          descricao: "Compra sintética",
          centavos: -300,
          repeticao: 1,
          possiveis: origens.map((origin, indice) => ({
            id: `00000000-0000-4000-8000-00000000000${indice + 2}`,
            tipo: indice === 0 ? "conta_a_pagar" : "lancamento",
            dia: "2026-03-16",
            centavos: -300,
            version: 1,
            description: `Referência ${indice + 1}`,
            account_id: indice < 2 ? null : account_id,
            origin,
          })),
        },
        {
          linha: 3,
          situacao: "possivel_vinculo",
          dia: "2026-03-16",
          descricao: "Outra compra",
          centavos: -300,
          repeticao: 2,
          possiveis: [
            {
              id: "00000000-0000-4000-8000-000000000009",
              tipo: "lancamento",
              dia: "2026-03-16",
              centavos: -300,
              version: 1,
              description: "Outro lançamento",
              account_id,
              origin: "lancamento",
            },
            {
              id: "00000000-0000-4000-8000-000000000008",
              tipo: "lancamento",
              dia: "2026-03-16",
              centavos: -300,
              version: 1,
              description: "Fatura paga",
              account_id,
              origin: "conta_paga",
            },
          ],
        },
      ],
    };
  });
  await abrirDestino(page, "/financas");
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await expect(janela.getByText(/Alterado depois da importação/)).toBeVisible();
  await expect(janela.getByText(/Usado no pagamento de uma fatura/)).toBeVisible();
  await expect(janela.getByText(/Usado em outro extrato/)).toBeVisible();
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n"),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const escolha = janela.getByLabel("O que fazer com a linha 2");
  await expect(janela.getByText("Faltam 2 escolhas de vínculo.")).toBeVisible();
  await janela.getByRole("button", { name: "Ir para próxima escolha" }).focus();
  await page.keyboard.press("Enter");
  await expect(escolha).toBeFocused();
  for (const trecho of [
    "Conta em aberto",
    "Conta paga sem conta bancária",
    "Lançamento:",
    "Transferência",
    "já importado",
  ]) {
    const opcao = escolha.locator("option", { hasText: trecho });
    await expect(opcao).toHaveCount(1);
    await expect(opcao).toContainText("16/03/2026");
    await expect(opcao).toContainText("Referência");
    await expect(opcao).toContainText("Corrente sintética");
    await expect(opcao).toBeEnabled();
  }
  await expect(
    escolha.locator("option", { hasText: "Conta paga sem conta bancária" }),
  ).toContainText("será associada");
  await escolha.selectOption("00000000-0000-4000-8000-000000000003");
  await expect(janela.getByText("Falta 1 escolha de vínculo.")).toBeVisible();
  await escolha
    .locator("xpath=ancestor::li")
    .getByRole("button", { name: "Próxima escolha de vínculo" })
    .focus();
  await page.keyboard.press("Enter");
  const proxima = janela.getByLabel("O que fazer com a linha 3");
  await expect(proxima).toBeFocused();
  await expect(proxima.locator("option", { hasText: "Fatura paga" })).toContainText(
    "Conta paga: Corrente sintética",
  );
  await expect(proxima.locator("option", { hasText: "Fatura paga" })).not.toContainText(
    "será associada",
  );
  await proxima.selectOption("criar");
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeEnabled();
});

test("mostra 25 opções com rolagem e prioriza as do mesmo dia", async ({ page, app }) => {
  await app.abrir();
  await page.evaluate(() => {
    const account_id = "00000000-0000-4000-8000-000000000001";
    window.memoria.previaDoExtrato = {
      oculto: false,
      versaoDaPreferencia: 1,
      codificacao: "utf8",
      separador: ";",
      linhas: [
        {
          linha: 2,
          situacao: "possivel_vinculo",
          dia: "2026-03-16",
          descricao: "Compra sintética",
          centavos: -300,
          repeticao: 1,
          // O dia diferente vem primeiro de propósito: a tela deve priorizar o mesmo dia.
          possiveis: Array.from({ length: 25 }, (_, indice) => ({
            id: `00000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`,
            tipo: "lancamento",
            dia: indice < 5 ? "2026-03-15" : "2026-03-16",
            centavos: -300,
            version: 1,
            description: `Opção sintética ${indice + 1}`,
            account_id,
            origin: "lancamento",
          })),
        },
      ],
    };
  });
  await abrirDestino(page, "/financas");
  await page.getByRole("button", { name: "Importar extrato" }).click();
  const janela = page.getByRole("dialog", { name: "Importar extrato" });
  await janela.getByLabel("Arquivo do extrato").setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n16/03/2026;Compra sintética;-3,00\n"),
  });
  await janela.getByRole("button", { name: "Ver prévia" }).click();
  const escolha = janela.getByLabel("O que fazer com a linha 2");
  await expect(escolha).toHaveAttribute("size", "7");
  await expect(escolha).toHaveCSS("overflow-y", "auto");
  const opcoes = escolha.locator("option");
  await expect(opcoes).toHaveCount(28);
  await expect(opcoes.nth(3)).toContainText("Opção sintética 6");
  await expect(opcoes.last()).toContainText("Opção sintética 5");
  const ultimaDoMesmoDia = "00000000-0000-4000-8000-000000000025";
  await escolha.selectOption(ultimaDoMesmoDia);
  await expect(escolha).toHaveValue(ultimaDoMesmoDia);
  await escolha.focus();
  await escolha.press("ArrowDown");
  await expect(escolha).toHaveValue("00000000-0000-4000-8000-000000000001");
  await expect(janela.getByRole("button", { name: "Confirmar importação" })).toBeEnabled();
});
