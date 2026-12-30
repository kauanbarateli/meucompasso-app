import { expect, test } from "@playwright/test";

for (const codigo of [
  "aceite_pendente",
  "sem_sessao",
  "conta_suspensa",
  "conta_excluida",
  "app_desatualizado",
]) {
  test(`o serviço aplicou antes da recusa ${codigo} e a correção fica na fila`, async ({
    page,
  }) => {
    await page.goto("/?cor6=sim");
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    const titulo = janela.getByLabel("O que você precisa fazer?");
    await titulo.fill("Texto A");
    await page.evaluate((recusa) => {
      window.cor6.falhas.push(`+${recusa}`, "indisponivel");
    }, codigo);
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(janela.getByRole("alert")).toBeVisible();
    await titulo.fill("Texto B");
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
      "Texto B",
    );
    const envios = await page.evaluate(() => window.cor6.envios);
    expect(envios).toHaveLength(2);
    expect(envios[1]).toEqual(envios[0]);
    await page.evaluate(() => window.cor6.confirmar());
    await expect
      .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
      .toEqual(["Texto B"]);
  });
}

test("resposta perdida depois da edição para B não faz a volta a A se perder", async ({ page }) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto A");
  await page.evaluate(() => {
    window.cor6.falhas.push("sem_resposta", "indisponivel", "indisponivel");
    window.cor6.falharGravacao = true;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await titulo.fill("Texto B");
  await page.evaluate(() => {
    window.cor6.perderNaGravacao = window.cor6.gravacoes + 2;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await titulo.fill("Texto A");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
    "Texto A",
  );
  const fila = await page.evaluate(() => window.cor6.fila());
  expect(fila).toMatchObject([
    { pendencia: { comando: { command: "criarTarefa", changes: { title: { next: "Texto A" } } } } },
    {
      pendencia: { comando: { command: "editarTarefa", changes: { title: { next: "Texto B" } } } },
    },
    {
      pendencia: { comando: { command: "editarTarefa", changes: { title: { next: "Texto A" } } } },
    },
  ]);
  await page.evaluate(() => window.cor6.confirmar());
  await expect
    .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
    .toEqual(["Texto A"]);
});
