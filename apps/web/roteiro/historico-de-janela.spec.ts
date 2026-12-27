import { expect, test } from "./casca.ts";

const janela = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: "Nova tarefa" });
const campo = (page: import("@playwright/test").Page) =>
  janela(page).getByLabel("O que você precisa fazer?");
async function preparar(page: import("@playwright/test").Page, app: import("./casca.ts").Casca) {
  // O site instala o ouvinte de janelas antes do Next e pode interromper o evento.
  await page.addInitScript(() => {
    window.addEventListener(
      "popstate",
      () => {
        document.documentElement.dataset.popDeProva = "sim";
      },
      true,
    );
  });
  await app.abrir();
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

    test("recarregar uma janela aberta não acrescenta uma volta vazia", async ({
      page,
      app,
      casca,
    }) => {
      await preparar(page, app);
      const painel = page.getByRole("heading", { name: "Tarefas de hoje" });
      if (casca === "next") {
        let liberar = () => {};
        const aguardar = new Promise<void>((pronto) => {
          liberar = pronto;
        });
        await page.route("**/_next/static/**/*.js", async (rota) => {
          await aguardar;
          await rota.continue().catch(() => {});
        });
        try {
          await page.reload({ waitUntil: "commit" });
          const tituloCoberto = page.locator("h3", { hasText: "Tarefas de hoje" });
          await expect(tituloCoberto).toBeAttached();
          await expect(tituloCoberto).toBeHidden();
        } finally {
          liberar();
          await page.unrouteAll({ behavior: "wait" });
        }
      } else {
        await page.reload();
      }
      await expect(painel).toBeVisible();
      expect(await page.evaluate(() => history.state?.__appJanela ?? null)).toBeNull();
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

test("uma regravação do estado do roteador conserva a janela e Voltar a fecha", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await expect(janela(page)).toBeVisible();
  const marca = await page.evaluate(() => history.state?.__appJanela);
  expect(marca).toBeTruthy();

  // Reproduz o estado que o HistoryUpdater do Next grava quando não preserva estado externo.
  await page.evaluate(() => {
    const anterior = history.state;
    history.replaceState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: anterior?.__PRIVATE_NEXTJS_INTERNALS_TREE },
      "",
      location.href,
    );
  });
  expect(await page.evaluate(() => history.state?.__appJanela)).toBe(marca);
  await expect(janela(page)).toBeVisible();
  await page.goBack();
  await expect(janela(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});
