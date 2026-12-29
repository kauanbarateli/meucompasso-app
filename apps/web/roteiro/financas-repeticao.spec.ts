/** Conta que se repete e valor a receber pela tela (MC18-03). */

import type { Page } from "@playwright/test";
import { abrirDestino } from "./abrir-destino.ts";
import { type Casca, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Precisa do serviço de verdade, que gera pela fila.");

const abrirFinancas = (page: Page) => abrirDestino(page, "/financas");
/** O relógio aqui é o de verdade: as datas partem do dia que o serviço diz. */
async function hojeDoServico(page: Page, app: Casca): Promise<string> {
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  return (await resposta.json()).data.hoje;
}
/** "2026-12" mais meses, e o nome do mês como a lista o escreve. */
function mes(dia: string, adiante: number) {
  const data = new Date(`${dia.slice(0, 7)}-01T12:00:00Z`);
  data.setUTCMonth(data.getUTCMonth() + adiante);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(data);
}
async function criar(page: Page, opcao: string) {
  const menu = page.locator("details.financas-criar");
  await menu.locator("summary").click();
  await menu.getByRole("button", { name: opcao, exact: true }).click();
}

test("cria uma conta mensal, muda só um mês e a tela pergunta o alcance", async ({ page, app }) => {
  await app.abrir("America/Sao_Paulo");
  await abrirFinancas(page);
  const hoje = await hojeDoServico(page, app);
  const contasDe = (adiante: number) =>
    page.getByRole("list", { name: `Contas de ${mes(hoje, adiante)}` });
  await criar(page, "Conta a pagar");
  const nova = page.getByRole("dialog", { name: "Adicionar conta" });
  await nova.getByLabel("Nome da conta").fill("Internet");
  await nova.getByLabel("Valor em R$").fill("119,90");
  await nova.getByLabel("Vencimento").fill(`${hoje.slice(0, 7)}-18`);
  await nova.getByLabel("Repetição").selectOption("mensal");
  await nova.getByRole("button", { name: "Salvar conta" }).click();
  await expect(nova).toHaveCount(0);

  await expect(contasDe(0).getByRole("button", { name: /Internet/ })).toBeVisible();
  await page.getByRole("button", { name: "Mês seguinte" }).click();
  await contasDe(1)
    .getByRole("button", { name: /Internet/ })
    .click();

  const janela = page.getByRole("dialog");
  await expect(janela.getByText("Repete todo mês.")).toBeVisible();
  await janela.getByRole("button", { name: "Editar conta" }).click();
  await janela.getByLabel("Valor em R$").fill("129,90");
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(janela.getByText("Escolha a que se aplica.")).toBeVisible();
  await janela.getByLabel("Aplicar a mudança a").selectOption("uma");
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(janela).toHaveCount(0);
  await expect(contasDe(1)).toContainText("R$ 129,90");

  await page.getByRole("button", { name: "Mês seguinte" }).click();
  await expect(contasDe(2)).toContainText("R$ 119,90");
});

test("um valor a receber fica na previsão até ser recebido", async ({ page, app }) => {
  await app.abrir("America/Sao_Paulo");
  await abrirFinancas(page);
  await criar(page, "Valor a receber");
  const nova = page.getByRole("dialog", { name: "Adicionar valor a receber" });
  await nova.getByLabel("Nome do valor").fill("Trabalho");
  await nova.getByLabel("Valor em R$").fill("3.000");
  // Do mês corrente: recebido, continua na lista.
  await nova.getByLabel("Previsto para").fill(await hojeDoServico(page, app));
  await nova.getByRole("button", { name: "Salvar valor" }).click();
  await expect(nova).toHaveCount(0);

  const aReceber = page.getByRole("list", { name: "A receber" });
  await aReceber.getByRole("button", { name: /Trabalho/ }).click();
  const janela = page.getByRole("dialog");
  await janela.getByRole("button", { name: "Registrar recebimento" }).click();
  await janela.getByRole("button", { name: "Confirmar recebimento" }).click();
  await expect(janela).toHaveCount(0);
  await expect(aReceber).toContainText("Recebido");
});
