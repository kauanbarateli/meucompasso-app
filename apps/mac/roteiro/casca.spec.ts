/** O que é só da casca do Mac, e por isso não está no roteiro das duas. */
import { expect, test } from "@playwright/test";

const ANTERIOR = "Tarefa da conta anterior";

test("o dia e os prazos saem do relógio do serviço, e não do Mac", async ({ page }) => {
  // O Mac atrasado uma semana.
  await page.clock.setFixedTime(new Date("2027-03-10T15:00:00Z"));
  await page.goto("/?hora=2027-03-17T15:00:00Z");

  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();

  await expect(page.locator("option[value=amanha]")).toHaveText("Amanhã, 18 de março");
});

async function perderASessao(page: import("@playwright/test").Page) {
  // A próxima leitura, a de quando a janela volta à frente, já não tem sessão.
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("A sessão acabou. Entre de novo para continuar.")).toBeVisible();
}

test("sem sessão a tela fica coberta, e o que estava escrito volta com a mesma conta", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate((titulo) => window.memoria.tarefaDeOntem(titulo), ANTERIOR);
  await page.reload();
  await expect(page.getByText(ANTERIOR)).toBeVisible();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByRole("dialog").getByRole("textbox").first();
  await campo.fill("Ainda por salvar");

  await perderASessao(page);
  // O aviso fica no meio da janela, e não num canto.
  const aviso = await page.locator(".casca-sem-sessao").boundingBox();
  const janela = page.viewportSize();
  expect(Math.abs((aviso?.x ?? 0) * 2 + (aviso?.width ?? 0) - (janela?.width ?? 0))).toBeLessThan(
    2,
  );
  await expect(page.getByText(ANTERIOR)).toBeHidden();
  await expect(campo).toBeHidden();
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(campo).toBeVisible();
  await expect(campo).toHaveValue("Ainda por salvar");
});

test("coberta, Voltar e Esc não fecham a janela, e o texto está lá quando a conta volta", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    window.addEventListener(
      "popstate",
      () => {
        document.documentElement.dataset.voltou = "sim";
      },
      true,
    );
  });
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const campo = janela.getByLabel("O que você precisa fazer?");
  await campo.fill("Ainda por salvar");

  await perderASessao(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.goBack();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.voltou)).toBe("sim");

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(janela).toBeVisible();
  await expect(campo).toHaveValue("Ainda por salvar");

  // Descoberta, a janela volta a fechar com Voltar, como antes.
  await page.goBack();
  await expect(janela).toHaveCount(0);
});

test("sair da página coberta não deixa nada da conta anterior", async ({ page }) => {
  await page.goto("/");
  await page.evaluate((titulo) => window.memoria.tarefaDeOntem(titulo), ANTERIOR);
  await page.reload();
  await expect(page.getByText(ANTERIOR)).toBeVisible();

  await perderASessao(page);
  // A memória sintética guarda no navegador: a conta seguinte começa sem a tarefa.
  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  await page.getByRole("button", { name: "Sair desta página" }).click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(page.getByText(ANTERIOR)).toHaveCount(0);
});
