import { expect, test } from "./casca.ts";

test("ao fechar tarefa aberta pelo Painel, o foco volta para a linha", async ({ page, app }) => {
  const titulo = "Tarefa aberta pelo Painel";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  // A tarefa foi criada fora da tela: a retomada pede ao Painel a leitura atualizada.
  // Antes de a página ligar ninguém ouve o evento: repete até a linha chegar.
  const linha = page.getByRole("button", { name: titulo, exact: true });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(linha).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await linha.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  await page.keyboard.press("Escape");
  await expect(detalhe).toBeHidden();
  await expect(linha).toBeFocused();
});

test("ao mover novamente um evento, o foco continua nele", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Novo evento" }).click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Mover duas vezes");
  await nova.getByLabel("Horário", { exact: true }).fill("10:00");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  const evento = page.getByRole("button", { name: /^Mover duas vezes/ });
  await expect(evento).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
  await evento.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  const mover = page.getByRole("dialog", { name: "Mover evento" });
  await expect(mover.getByLabel("Horário", { exact: true })).toHaveValue("10:15");
  await page.evaluate(() => {
    const dialogo = document.querySelector<HTMLDialogElement>("dialog[open]");
    if (!dialogo) throw new Error("Falta a janela de mover.");
    const fechar = dialogo.close.bind(dialogo);
    dialogo.close = () => {
      fechar();
      const alvo = document.querySelector<HTMLButtonElement>(
        'button[aria-label^="Mover duas vezes"]',
      );
      alvo?.focus();
      alvo?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    };
  });
  await mover.getByRole("button", { name: "Mover compromisso" }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(evento).toBeFocused();
  await expect(evento).toHaveAttribute("data-movendo", "true");
});
