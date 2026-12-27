import { expect, test } from "./casca.ts";

async function abrirAparencia(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await expect(page.getByRole("heading", { name: "Aparência" })).toBeVisible();
}

test("troca o tema sem recarregar e conserva a escolha ao abrir de novo", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await app.abrir();
  await abrirAparencia(page);
  const tema = page.getByRole("combobox", { name: "Tema" });
  await tema.selectOption("grafite");
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  await expect(tema).toBeEnabled();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  await expect(page.getByRole("combobox", { name: "Tema" })).toHaveValue("grafite");
});

test("volta à escolha anterior e avisa quando o envio não chega", async ({ page, app }) => {
  await app.abrir();
  await abrirAparencia(page);
  const liberar = await app.segurarEnvio();
  const tema = page.getByRole("combobox", { name: "Tema" });
  await tema.selectOption("grafite");
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  await liberar("sem_chegar");
  const aviso = page.locator("section.conta-aparencia").getByRole("alert");
  await expect(aviso).toHaveText("Sem resposta. Confira a conexão e tente de novo.");
  await expect(
    page.getByText("Sem resposta. Confira a conexão e tente de novo.", { exact: true }),
  ).toHaveCount(1);
  await expect(tema).toHaveValue("sistema");
  await expect(page.locator("html")).not.toHaveAttribute("data-mc-theme", /.+/);
});

test("redução do sistema prevalece sobre a escolha", async ({ page, app }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await abrirAparencia(page);
  await expect(page.getByText("O sistema também reduz o movimento.")).toBeVisible();
  expect(
    await page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--mc-duracao-dialogo"),
      ),
    ),
  ).toBe(0);
});

test("o HTML da web traz o tema escolhido antes do cliente", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A resposta HTML é da casca web.");
  await page.emulateMedia({ colorScheme: "light" });
  await app.abrir();
  await abrirAparencia(page);
  const tema = page.getByRole("combobox", { name: "Tema" });
  await tema.selectOption("grafite");
  await expect(tema).toBeEnabled();
  const html = await (await page.request.get("/")).text();
  expect(html).toMatch(/<html\b[^>]*data-mc-theme="grafite"/);
});

test("outra janela da mesma conta recebe a escolha ao voltar ao foco", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova usa duas sessões web da mesma conta.");
  await app.abrir();
  await abrirAparencia(page);
  const outra = await page.context().newPage();
  await outra.goto("/");
  await abrirAparencia(outra);
  const tema = outra.getByRole("combobox", { name: "Tema" });
  await tema.selectOption("grafite");
  await expect(tema).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("combobox", { name: "Tema" })).toHaveValue("grafite");
  await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  await outra.close();
});
