import { ENDERECOS } from "../telas/enderecos.ts";
import { conferirPixelsDaCaptura } from "./capturas.ts";
import { expect, test } from "./casca.ts";

for (const modo of ["lista", "painel"]) {
  test(`mostra as ações registradas ao abrir pelo ${modo}`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "O registro sintético roda na casca em memória.");
    const titulo = "Rever o rascunho certo";
    await app.abrir();
    await app.tarefaDeOntem("Outro rascunho");
    await app.tarefaDeOntem(titulo);
    await page.goto(
      `${modo === "painel" ? ENDERECOS.painel : ENDERECOS.tarefas}?acoesDeTarefas=${modo}`,
    );
    await page.getByRole("button", { name: titulo, exact: true }).click();

    const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
    await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
    const primeira = detalhe.getByRole("button", { name: `Primeira ação: ${titulo}` });
    const segunda = detalhe.getByRole("button", { name: "Segunda ação" });
    await expect(primeira).toBeVisible();
    const id = new URL(page.url()).searchParams.get("tarefa");
    expect(id).toBeTruthy();
    await expect(primeira).toHaveAttribute("data-tarefa-recebida", id ?? "");
    await expect(segunda).toBeVisible();
    const botoes = await detalhe.getByRole("button").allTextContents();
    expect(botoes.indexOf("Excluir tarefa")).toBeGreaterThanOrEqual(0);
    expect(botoes.indexOf("Excluir tarefa")).toBeLessThan(
      botoes.indexOf(`Primeira ação: ${titulo}`),
    );
    expect(botoes.indexOf(`Primeira ação: ${titulo}`)).toBeLessThan(botoes.indexOf("Segunda ação"));
  });
}

test("a captura do detalhe é idêntica com registro ausente ou vazio", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "O registro sintético roda na casca em memória.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await app.tarefaDeOntem("Uma tarefa sem ações extras");
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  async function capturar(modo: string) {
    await page.goto(`${ENDERECOS.tarefas}?acoesDeTarefas=${modo}`);
    await page.getByRole("button", { name: "Uma tarefa sem ações extras", exact: true }).click();
    await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(
      "Uma tarefa sem ações extras",
    );
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return detalhe.screenshot({ animations: "disabled", caret: "hide" });
  }
  const vazia = await capturar("vazia");
  const ausente = await capturar("ausentes");
  await conferirPixelsDaCaptura(page, vazia, ausente, "Detalhes sem ações extras");
});
