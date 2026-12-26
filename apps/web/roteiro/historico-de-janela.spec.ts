import { expect, test } from "./casca.ts";

const janela = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: "Nova tarefa" });
const campo = (page: import("@playwright/test").Page) =>
  janela(page).getByLabel("O que você precisa fazer?");
async function preparar(page: import("@playwright/test").Page, app: import("./casca.ts").Casca) {
  await app.abrir();
  await page.evaluate(() => {
    window.addEventListener(
      "popstate",
      () => {
        document.documentElement.dataset.popDeProva = "sim";
      },
      true,
    );
  });
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await campo(page).fill("Rascunho sintético");
}

for (const tema of ["light", "dark"] as const) {
  test.describe(`tema ${tema}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
    });
    for (const modo of ["salto", "duas voltas"] as const) {
      test(`${modo} fecha a janela mesmo ao sair da tela`, async ({ page, app }) => {
        await preparar(page, app);
        await page.evaluate((modo) => {
          delete document.documentElement.dataset.popDeProva;
          if (modo === "salto") history.go(-2);
          else {
            history.back();
            history.back();
          }
        }, modo);
        await expect(janela(page)).toHaveCount(0);
        await page.getByRole("link", { name: "Painel", exact: true }).click();
        await expect(janela(page)).toHaveCount(0);
        await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
        await expect(campo(page)).toHaveValue("");
      });
      test(`${modo} durante envio conserva o texto se falhar`, async ({ page, app }) => {
        await preparar(page, app);
        const liberar = await app.segurarEnvio();
        await janela(page).getByRole("button", { name: "Salvar tarefa" }).click();
        await expect(janela(page).getByRole("button", { name: "Salvar tarefa" })).toBeDisabled();
        await page.evaluate((modo) => {
          delete document.documentElement.dataset.popDeProva;
          if (modo === "salto") history.go(-2);
          else {
            history.back();
            history.back();
          }
        }, modo);
        await expect
          .poll(() => page.evaluate(() => document.documentElement.dataset.popDeProva))
          .toBe("sim");
        await expect(janela(page)).toBeVisible();
        await expect(campo(page)).toHaveValue("Rascunho sintético");
        await liberar("sem_chegar");
        await expect(janela(page).getByRole("alert")).toBeVisible();
        await expect(campo(page)).toHaveValue("Rascunho sintético");
      });
    }

    test("Cancelar e sair da tela no mesmo gesto finaliza a janela", async ({ page, app }) => {
      await preparar(page, app);
      await page.evaluate(() => {
        window.addEventListener("popstate", () => history.back(), { once: true });
      });
      await janela(page).getByRole("button", { name: "Cancelar" }).click();
      await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();

      await page.getByRole("link", { name: "Painel", exact: true }).click();
      await expect(janela(page)).toHaveCount(0);
      await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
      await expect(campo(page)).toHaveValue("");
    });

    test("Escape repetido durante envio conserva a janela e o texto", async ({ page, app }) => {
      await preparar(page, app);
      const liberar = await app.segurarEnvio();
      await janela(page).getByRole("button", { name: "Salvar tarefa" }).click();
      await expect(janela(page).getByRole("button", { name: "Salvar tarefa" })).toBeDisabled();
      for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
      await liberar("sem_chegar");
      await expect(janela(page).getByRole("alert")).toBeVisible();
      await expect(campo(page)).toHaveValue("Rascunho sintético");
    });

    test("recarregar uma janela aberta não acrescenta uma volta vazia", async ({ page, app }) => {
      await preparar(page, app);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
    });

    test("a casca pode segurar a janela por fora", async ({ page, app, casca }) => {
      test.skip(casca !== "memoria", "O sinal é fornecido pela casca sintética.");
      await page.addInitScript(() => sessionStorage.setItem("segurarJanelasDeProva", "sim"));
      await preparar(page, app);
      await page.goBack();
      await expect(janela(page)).toBeVisible();
      await expect(campo(page)).toHaveValue("Rascunho sintético");
    });

    test("Escape repetido não deixa entrada vazia no histórico", async ({ page, app }) => {
      await preparar(page, app);
      await page.keyboard.press("Escape");
      await expect(janela(page)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.goBack();
      await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
    });
  });
}

test("um close atrasado deixa o foco na janela que abriu depois", async ({ page, app }) => {
  await app.abrir();
  const abrir = page.getByRole("button", { name: "Adicionar tarefa" }).first();
  await abrir.click();
  await expect(janela(page)).toBeVisible();

  await janela(page).evaluate((anterior) => {
    const abrirAntesDoClose = (evento: Event) => {
      if (evento.target !== anterior) return;
      document.removeEventListener("close", abrirAntesDoClose, true);
      const proxima = document.createElement("dialog");
      proxima.setAttribute("aria-label", "Janela seguinte");
      const campo = document.createElement("input");
      campo.setAttribute("aria-label", "Campo seguinte");
      proxima.append(campo);
      document.body.append(proxima);
      // O navegador já fechou a anterior. A próxima abre antes de o React receber aquele close.
      proxima.show();
      campo.focus();
    };
    document.addEventListener("close", abrirAntesDoClose, true);
  });
  await janela(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(janela(page)).toHaveCount(0);
  const proxima = page.getByRole("dialog", { name: "Janela seguinte" });
  await expect(proxima.getByRole("textbox", { name: "Campo seguinte" })).toBeFocused();

  await proxima.evaluate((elemento) => elemento.remove());
  await abrir.click();
  await janela(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(abrir).toBeFocused();
});
