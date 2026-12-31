import type { Page } from "@playwright/test";
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const SEM_ENVIO = "O envio de e-mail ainda não está disponível.";
// Meu perfil diz a mesma frase na mesma tela: aqui vale a do bloco de avisos.
const semEnvio = (page: Page) =>
  page
    .locator("section, div")
    .filter({ hasText: "Desligar cancela os próximos avisos do tipo" })
    .last()
    .getByText(SEM_ENVIO);

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

/**
 * O serviço do roteiro roda como em produção, sem provedor de correio, e a opção some. A leitura
 * diz se há correio; o resto da resposta, e toda gravação, são do serviço.
 */
async function comCorreio(page: Page, disponivel: boolean) {
  await page.route("**/api/v1/consultas/preferenciasDeAvisos**", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.data.emailDisponivel = disponivel;
    await rota.fulfill({ response: resposta, json: corpo });
  });
}

test("a preferência por e-mail começa desligada e não desliga a central", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A gravação usa a API real da casca web.");
  await app.abrir();
  await comCorreio(page, true);
  await page.goto("/ajustes/avisos");
  const central = page.getByRole("checkbox", { name: "Avisos de contas a pagar", exact: true });
  const email = page.getByRole("checkbox", { name: "Receber avisos de contas a pagar por e-mail" });
  await expect(central).toBeChecked();
  await expect(email).not.toBeChecked();
  // As áreas clicáveis incluem os textos. As caixas sozinhas não acusam rótulos colados.
  const tasks = page.getByRole("checkbox", { name: "Avisos de tarefas", exact: true });
  const options = page.locator("label").filter({ has: tasks.or(central).or(email) });
  await expect(options).toHaveCount(3);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const gap = await options.evaluateAll((labels) => {
      const [first, second, third] = labels.map((label) => label.getBoundingClientRect());
      if (!first || !second || !third) return 0;
      return Math.min(second.top - first.bottom, third.top - second.bottom);
    });
    expect(gap).toBeGreaterThanOrEqual(8);
  }
  await expect(page.getByText("Confirme seu e-mail para receber avisos por ele.")).toBeVisible();
  await capturarVariantes(page, {
    ticket: "MC28-03",
    titulo: "Avisos por e-mail",
    tela: "avisos-email",
    estado: "confirmacao-pendente",
  });
  // A caixa muda na hora; recarregar antes da resposta abortaria a gravação.
  const gravado = () => page.waitForResponse("**/api/v1/comandos");
  let resposta = gravado();
  await email.check();
  await expect(email).toBeChecked();
  await resposta;
  await capturarVariantes(page, {
    ticket: "MC28-03",
    titulo: "Avisos por e-mail",
    tela: "avisos-email",
    estado: "ativado",
  });
  await page.reload();
  await expect(email).toBeChecked();
  await expect(central).toBeChecked();
  // Sem envio a opção some, e mexer no resto não apaga a escolha gravada.
  await page.unroute("**/api/v1/consultas/preferenciasDeAvisos**");
  await comCorreio(page, false);
  await page.reload();
  await expect(semEnvio(page)).toBeVisible();
  for (const marcar of [false, true]) {
    resposta = gravado();
    const depois = page.waitForResponse("**/api/v1/consultas/preferenciasDeAvisos**");
    await central.setChecked(marcar);
    await resposta;
    await depois;
  }
  await page.unroute("**/api/v1/consultas/preferenciasDeAvisos**");
  await comCorreio(page, true);
  await page.reload();
  await expect(email).toBeChecked();
  await expect(semEnvio(page)).toHaveCount(0);
  resposta = gravado();
  const relido = page.waitForResponse("**/api/v1/consultas/preferenciasDeAvisos**");
  await email.uncheck();
  await expect(email).not.toBeChecked();
  await expect(central).toBeChecked();
  await resposta;
  // Sem leitura no ar ao encerrar: o desvio dela falharia depois do fim do roteiro.
  await relido;
});

test("sem correio configurado a opção de e-mail não aparece", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A leitura usa a API real da casca web.");
  await app.abrir();
  await comCorreio(page, false);
  await page.goto("/ajustes/avisos");
  await expect(
    page.getByRole("checkbox", { name: "Avisos de contas a pagar", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Receber avisos de contas a pagar por e-mail" }),
  ).toHaveCount(0);
  await expect(semEnvio(page)).toBeVisible();
});

test("mostra a confirmação de cancelamento por e-mail", async ({ page, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.goto("/cancelar-avisos?codigo=sintetico");
  await expect(page.getByRole("heading", { name: "Cancelar avisos por e-mail" })).toBeVisible();
  await capturarVariantes(page, {
    ticket: "MC28-03",
    titulo: "Cancelar avisos por e-mail",
    tela: "cancelar-avisos",
    estado: "confirmacao",
  });
  await page.route("**/api/cancelar-avisos**", (rota) =>
    rota.fulfill({
      status: 200,
      contentType: "text/plain; charset=utf-8",
      body: "Os avisos por e-mail foram desligados. A central de avisos continua ligada.",
    }),
  );
  await page.getByRole("button", { name: "Desligar avisos por e-mail" }).click();
  await expect(
    page.getByText("Os avisos por e-mail foram desligados.", { exact: false }),
  ).toBeVisible();
  await capturarVariantes(page, {
    ticket: "MC28-03",
    titulo: "Cancelar avisos por e-mail",
    tela: "cancelar-avisos",
    estado: "desligado",
  });
});
