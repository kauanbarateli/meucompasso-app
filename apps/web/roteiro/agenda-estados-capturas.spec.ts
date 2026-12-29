// capturas: MC11-01
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const dados = { ticket: "MC11-01", titulo: "Agenda", tela: "agenda" } as const;

test("apresenta carregamento, erro e falta de permissão", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  const url = "**/api/v1/consultas/semanaDaAgenda**";
  let liberar = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route(url, async (rota) => {
    await espera;
    await rota.fulfill({
      status: 503,
      json: { error: { code: "indisponivel", message: "Falha sintética." } },
    });
  });
  await page.goto("/agenda");
  await expect(page.getByRole("status").filter({ hasText: "Carregando a semana" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "carregando" }, [1440, 768, 320]);
  liberar();
  await expect(page.getByText("Não foi possível carregar a Agenda")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "erro" }, [1440, 768, 320]);
  await page.unrouteAll({ behavior: "wait" });
  await page.route(url, (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.reload();
  await expect(page.getByText("Seu acesso atual não permite ler a Agenda.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
});
