// REV3-MC11-01 sobre 79adea09. Copie para apps/web/roteiro/. NÃO foi rodado: navegador só no GitHub.
// Esperado hoje: os dois vermelhos. O 1 fica verde em 8b83b794, antes de fa355935.
import { expect, test } from "./casca.ts";

test("rev3 1. tarefa aberta pelo Painel: ao fechar, o foco vai para a linha dela", async ({
  page,
  app,
}) => {
  const titulo = "Tarefa aberta pelo Painel";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  // A mudança de tela põe o foco no título; a folha abre depois. Ao fechar, o navegador devolve ao
  // título sozinho, e o Dialogo toma isso por escolha da pessoa.
  await page.getByRole("button", { name: titulo, exact: true }).press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  await page.keyboard.press("Escape");
  await expect(detalhe).toBeHidden();
  await expect(page.getByRole("button", { name: titulo, exact: true })).toBeFocused();
});

test("rev3 2. depois de mover, o foco que a pessoa já levou a um evento fica nele", async ({
  page,
  app,
}) => {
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
