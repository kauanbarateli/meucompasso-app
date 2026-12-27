import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";

const AJUSTES = "/ajustes/conexoes";
const pasta = new URL("../../../test-results/capturas-mc09-01/", import.meta.url);

async function capturar(page: Page, nome: string) {
  const tema = test.info().project.name;
  if (tema.startsWith("safari")) return;
  await page.screenshot({
    path: fileURLToPath(new URL(`${tema}-${nome}.png`, pasta)),
    animations: "disabled",
  });
}

async function conceder(page: Page, decisao: "Conceder tudo" | "Conceder só a identidade") {
  await expect(page.getByRole("heading", { name: "Google", exact: true })).toBeVisible();
  await page.getByRole("button", { name: decisao, exact: true }).click();
  await expect(page).toHaveURL(/\/ajustes\/conexoes\?/);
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
  await linha.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Google" });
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

test("volta a caixa ao estado anterior quando o serviço recusa a escolha", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(AJUSTES);
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await conceder(page, "Conceder tudo");

  await page.getByRole("button", { name: /Google · Conta 1/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  const calendario = detalhe.getByRole("checkbox", { name: "Agenda pessoal", exact: true });
  await expect(calendario).toBeVisible();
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
  await calendario.click();
  await expect(detalhe.getByRole("alert")).toHaveText(
    "Não foi possível guardar a escolha. Tente de novo.",
  );
  await expect(calendario).not.toBeChecked();
  await capturar(page, "falha-de-escolha");
  await calendario.click();
  await expect.poll(() => pedidos.length).toBe(2);
  expect(pedidos[1]).toBe(pedidos[0]);
  await expect(calendario).toBeChecked();
});
