// capturas: MC04-03
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const dados = { ticket: "MC04-03", titulo: "Áreas em Ajustes", tela: "areas" } as const;

test("apresenta as áreas, a confirmação e a falta de permissão", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.locator('a[href="/ajustes/areas"]').click();
  const areas = page.locator("section", {
    has: page.getByRole("heading", { name: "Áreas", exact: true }),
  });
  await expect(areas).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "lista" }, [1440, 768, 320]);
  await areas.getByRole("button", { name: "Desativar: Projetos" }).click();
  await expect(page.getByRole("dialog", { name: "Desativar Projetos?" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "confirmar-desativacao" }, [1440, 768, 320]);
  await page
    .getByRole("dialog", { name: "Desativar Projetos?" })
    .getByRole("button", { name: "Desativar", exact: true })
    .click();
  await expect(areas.getByRole("button", { name: "Reativar: Projetos" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "area-desativada" }, [1440, 768, 320]);
  await page.goto("/projetos");
  await expect(page.getByText(/Você desativou/)).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "tela-desativada" }, [1440, 768, 320]);
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.locator('a[href="/ajustes/areas"]').click();
  await page.route("**/api/v1/consultas/escolhasDeModulos**", (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.reload();
  await expect(page.getByText("Você não tem permissão para mudar as áreas.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
});

test("apresenta carregamento, erro e ausência de conexão", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  let liberar = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/escolhasDeModulos**", async (rota) => {
    await espera;
    await rota.fulfill({
      status: 503,
      json: { error: { code: "indisponivel", message: "Falha sintética." } },
    });
  });
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.locator('a[href="/ajustes/areas"]').click();
  await expect(page.getByRole("status").filter({ hasText: "Carregando áreas" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "carregando" }, [1440, 768, 320]);
  liberar();
  await expect(page.getByText("Não foi possível carregar as áreas.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "erro" }, [1440, 768, 320]);
  await page.unrouteAll({ behavior: "wait" });
  await page.route("**/api/v1/consultas/escolhasDeModulos**", (rota) => rota.abort("failed"));
  await page.reload();
  await expect(page.getByText("As áreas precisam de internet.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-internet" }, [1440, 768, 320]);
});
