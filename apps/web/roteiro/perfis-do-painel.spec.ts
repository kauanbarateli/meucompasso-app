import { expect, test } from "./casca.ts";

test("cria um perfil, escolhe os blocos e conserva a seleção", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await expect(janela.getByRole("button", { name: "Excluir" })).toBeDisabled();
  await expect(janela.getByText("O último perfil não pode ser excluído.")).toBeVisible();
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  const primeiro = janela.getByRole("listitem").first();
  const nome = await primeiro.locator("strong").innerText();
  await primeiro.getByRole("checkbox", { name: "Mostrar" }).uncheck();
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
  await expect(page.getByRole("heading", { name: nome, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Escolher perfil: Trabalho" }).click();
  await page
    .getByRole("dialog", { name: "Perfis do painel" })
    .getByRole("button", { name: /Visão geral/ })
    .click();
  await expect(page.getByRole("button", { name: "Escolher perfil: Visão geral" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Visão geral" })).toBeVisible();
});

test("reordena por teclado e anuncia a posição", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  const nome = await janela
    .getByRole("button", { name: /^Descer / })
    .first()
    .getAttribute("aria-label");
  if (!nome) throw new Error("Controle de reordenação sem nome.");
  const mover = janela.getByRole("button", { name: nome, exact: true });
  await mover.focus();
  await page.keyboard.press("Enter");
  await expect(janela.getByRole("status")).toContainText("posição");
  await expect(mover).toBeFocused();
});

test("edições em duas janelas pedem escolha antes de substituir a outra", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa duas janelas da mesma conta no serviço.");
  await app.abrir();
  const outra = await page.context().newPage();
  await outra.goto("/");
  for (const janela of [page, outra])
    await janela.getByRole("button", { name: "Personalizar painel" }).click();
  const primeira = page.getByRole("dialog", { name: "Personalizar painel" });
  const segunda = outra.getByRole("dialog", { name: "Personalizar painel" });
  await primeira.getByLabel("Nome do perfil").fill("Primeira versão");
  await segunda.getByLabel("Nome do perfil").fill("Minha versão");
  await primeira.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(primeira).toHaveCount(0);
  await segunda.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(segunda.getByRole("alert")).toContainText("Escolha qual versão manter");
  await segunda.getByRole("button", { name: "Usar minha versão" }).click();
  await expect(outra.getByRole("button", { name: "Escolher perfil: Minha versão" })).toBeVisible();
  await outra.close();
});

test("protege alterações do perfil antes de fechar", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByLabel("Nome do perfil").fill("Alteração ainda não salva");
  await expect(janela.getByRole("button", { name: "Novo perfil" })).toBeDisabled();
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Alteração ainda não salva");
  await page.keyboard.press("Escape");
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toHaveCount(0);
});

test("Ajustes abre os perfis por Personalizar e por Perfil do painel", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  const personalizar = page.getByRole("button", { name: "Personalizar", exact: true });
  await personalizar.click();
  const gestao = page.getByRole("dialog", { name: "Personalizar painel" });
  await expect(gestao).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gestao).toHaveCount(0);
  await expect(personalizar).toBeFocused();

  const linha = page.getByRole("button", { name: /^Perfil do painel/ });
  await expect(linha).toContainText("Visão geral");
  await linha.click();
  const perfis = page.getByRole("dialog", { name: "Perfis do painel" });
  await expect(perfis.getByRole("button", { name: /Visão geral/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(perfis).toHaveCount(0);
  await expect(linha).toBeFocused();
});
