/** O perfil falhou, a pessoa escreve uma tarefa e a janela volta à frente. A falha é de propósito. */
import { expect, test } from "./casca.ts";

test("rascunho com o perfil em falha", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A falha é uma resposta HTTP do serviço.");
  test.setTimeout(90_000);
  await app.abrir();
  await page.goto("/tarefas");
  await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
  let vez = 0;
  const liberar = Promise.withResolvers<void>();
  await page.route(/\/consultas\/perfisDoPainel/, async (r) => {
    vez += 1;
    if (vez === 1) return r.fulfill({ status: 503, json: { error: { code: "indisponivel", message: "Falha de prova." } } });
    if (vez === 2) await liberar.promise;
    return r.continue();
  });
  await page.locator("nav").getByRole("link", { name: "Painel", exact: true }).first().click();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill("Texto que não pode sumir");
  const ver = async () =>
    `janela ${await page.getByRole("dialog").count()} campo ${await campo.count()} visivel ${await campo.first().isVisible().catch(() => false)} texto ${await campo.first().inputValue({ timeout: 500 }).catch(() => "PERDIDO")} espera ${await page.locator(".painel-espera").count()}`;
  const antes = await ver();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => vez).toBeGreaterThan(1);
  await page.waitForTimeout(1_000);
  const durante = await ver();
  liberar.resolve();
  await page.waitForTimeout(3_000);
  throw new Error(`DIAGNOSTICO antes: ${antes} | durante: ${durante} | depois: ${await ver()}`);
});
