import type { Page } from "@playwright/test";
import { type Casca, expect, test } from "./casca.ts";

const TELAS = ["Tarefas", "Painel"];
const SO_NA_WEB = "A prova muda a resposta do serviço web.";

/**
 * O catálogo travado é provado no teste de banco; aqui, o que a tela faz com a resposta. A volta
 * do serviço é perguntada quando o pedido sai: o que saiu antes continua sem o ClickUp.
 */
async function abrirComClickUpFora(app: Casca, page: Page, voltou: () => Promise<boolean>) {
  await app.abrir();
  await app.tarefaDeOntem("Tarefa própria sintética");
  await page.route("**/api/v1/consultas/{listaDeTarefas,tarefasDeHoje}*", async (rota) => {
    const fora = !(await voltou());
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    if (fora && corpo.data) corpo.data.indisponiveis = ["clickup"];
    await rota.fulfill({ response: resposta, json: corpo });
  });
  return {
    aviso: page.getByText("ClickUp indisponível", { exact: true }),
    propria: page.getByText("Tarefa própria sintética", { exact: true }).first(),
    ir: (tela: string) => page.getByRole("link", { name: tela, exact: true }).first().click(),
  };
}

test("com o ClickUp sem responder, a lista e o Painel avisam, e tentar de novo tira o aviso", async ({
  app,
  casca,
  page,
}) => {
  test.skip(casca !== "next", SO_NA_WEB);
  // O serviço volta por causa do toque: antes dele, nenhuma releitura tira o botão da frente.
  const { aviso, propria, ir } = await abrirComClickUpFora(app, page, () =>
    page.evaluate(() => document.documentElement.dataset.tocou === "sim"),
  );
  const tentar = page.getByRole("button", { name: "Tentar de novo" });
  for (const tela of TELAS) {
    await page.evaluate(() => delete document.documentElement.dataset.tocou);
    await ir(tela);
    await expect(aviso).toBeVisible();
    await expect(propria).toBeVisible();
    // O ouvinte do botão roda antes de a tela fazer o pedido.
    await tentar.evaluate((botao) =>
      botao.addEventListener("click", () => {
        document.documentElement.dataset.tocou = "sim";
      }),
    );
    await tentar.click();
    await expect(aviso).toHaveCount(0);
    await expect(propria).toBeVisible();
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("quando o ClickUp volta e ninguém toca, o aviso sai sozinho na releitura", async ({
  app,
  casca,
  page,
}) => {
  test.skip(casca !== "next", SO_NA_WEB);
  let voltou = false;
  const { aviso, propria, ir } = await abrirComClickUpFora(app, page, async () => voltou);
  for (const tela of TELAS) {
    voltou = false;
    await ir(tela);
    await expect(aviso).toBeVisible();
    voltou = true;
    // A pessoa volta à janela, e a tela relê.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(aviso).toHaveCount(0);
    await expect(propria).toBeVisible();
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
