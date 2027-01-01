import { expect, test } from "./casca.ts";

test("a escolha de envio automático é explícita e pode ser desligada", async ({
  app,
  page,
  casca,
}) => {
  const calendario = "00000000-0000-4000-8000-000000000601";
  let regra: { id: string; calendar_id: string; enabled: boolean; version: number } | null = null;
  await page.route("**/api/v1/consultas/regrasDeTranscricao", (rota) =>
    rota.fulfill({
      json: {
        data: {
          calendars: [
            { calendar_id: calendario, name: "Trabalho sintético", rule: regra, next: null },
          ],
        },
      },
    }),
  );
  await page.route("**/api/v1/comandos", async (rota) => {
    const operacao = rota.request().postDataJSON();
    if (!["criarRegraDeTranscricao", "alterarRegraDeTranscricao"].includes(operacao.command))
      return rota.fallback();
    regra = {
      id: operacao.entity_id,
      calendar_id: calendario,
      enabled: operacao.changes.enabled.next,
      version: (regra?.version ?? 0) + 1,
    };
    return rota.fulfill({
      json: {
        receipt: {
          contract: "sync/v1",
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: regra.version,
          change_number: 1,
          recorded_at: "2026-03-16T14:00:00Z",
          conflicts: [],
          last_change: null,
        },
      },
    });
  });
  await app.abrir();
  if (casca === "next") await page.goto("/ajustes/timbro");
  else {
    await page.getByRole("link", { name: /minha conta/i }).click();
    await page.locator('a[href="/ajustes/timbro"]').click();
  }
  const secao = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Timbro", exact: true }) })
    .last();
  await expect(secao.getByText("Envio automático desligado")).toBeVisible();
  await secao.getByRole("button", { name: "Autorizar envio automático" }).click();
  await expect(secao.getByText("Envio automático autorizado")).toBeVisible();
  await expect(secao.getByText("Nenhuma reunião nas próximas 24 horas.")).toBeVisible();
  await secao.getByRole("button", { name: "Desligar envio automático" }).click();
  await expect(secao.getByText("Envio automático desligado")).toBeVisible();
});
