import { abrirDestino } from "./abrir-destino.ts";
import { expect, test } from "./casca.ts";

for (const width of [390, 1440]) {
  test(`Ajustes a ${width} px rola sem barra por teclado, roda e foco`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 540 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.abrir();
    await abrirDestino(page, "/ajustes");
    const links = page.locator(".ajustes-lista a");
    await expect(links.first()).toBeVisible();
    // Na Cápsula estreita só o conteúdo acima da barra rola. No desktop rola a página.
    const viewport = page.locator(width === 390 ? "main" : "html");
    const position = () => viewport.evaluate((el) => Math.round(el.scrollTop));
    const top = async () => {
      // A rolagem do teclado e da roda termina depois do primeiro deslocamento.
      let anterior = -1;
      await expect
        .poll(async () => {
          const atual = await position();
          const parada = atual === anterior;
          anterior = atual;
          return parada;
        })
        .toBe(true);
      await viewport.evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
      await expect.poll(position).toBe(0);
    };
    await expect(viewport).toHaveCSS("scrollbar-width", "none");
    await links.first().focus();
    await top();
    await page.keyboard.press("PageDown");
    await expect.poll(position).toBeGreaterThan(0);
    await top();
    await page.mouse.move(width / 2, 240);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 16);
    await expect.poll(position).toBeGreaterThan(0);
    await top();
    await links.last().focus();
    await expect(links.last()).toBeFocused();
    await expect(links.last()).toBeInViewport();
    await expect.poll(position).toBeGreaterThan(0);
    await page.locator("#abrir-ajustes-timbro").click();
    const title = page.locator("#ajustes-timbro .bloco-cabecalho").first();
    await expect(title).toBeVisible();
    const space = await title.evaluate((el) => {
      const card = el.closest(".bloco");
      if (!card) throw new Error("Falta o bloco de transcrição.");
      return el.getBoundingClientRect().top - card.getBoundingClientRect().top;
    });
    expect(space).toBeGreaterThanOrEqual(16);
  });
}

test("Excluir curso separa as ações e Cancelar mantém o curso", async ({ page, app }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await app.abrir();
  await abrirDestino(page, "/estudos");
  await page.getByRole("button", { name: "Novo curso" }).click();
  const form = page.getByRole("dialog", { name: "Novo curso" });
  await form.getByLabel("Nome do curso").fill("História da arte");
  await form.getByLabel("Criar caderno").uncheck();
  await form.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Nova matéria" })).toBeVisible();
  await page.getByRole("button", { name: "Excluir curso" }).click();
  const dialog = page.getByRole("dialog", { name: "Excluir curso" });
  const cancel = dialog.getByRole("button", { name: "Cancelar" });
  const confirm = dialog.getByRole("button", { name: "Excluir curso" });
  await expect(confirm).toHaveClass(/botao--perigo/);
  await expect(cancel).toBeInViewport();
  await expect(confirm).toBeInViewport();
  const a = await cancel.boundingBox();
  const b = await confirm.boundingBox();
  if (!a || !b) throw new Error("Ações da janela ausentes.");
  expect(Math.max(b.x - a.x - a.width, b.y - a.y - a.height)).toBeGreaterThanOrEqual(8);
  await cancel.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Nova matéria" })).toBeVisible();
});
