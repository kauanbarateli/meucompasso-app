import { expect, test } from "./casca.ts";

test("encerra uma conexão de transcrição e informa que os documentos permanecem", async ({
  app,
  page,
  casca,
}) => {
  let ativo = true;
  await page.route("**/api/v1/consultas/conexoesDeTranscricao", (rota) =>
    rota.fulfill({
      json: {
        data: {
          devices: ativo
            ? [
                {
                  id: "a".repeat(43),
                  name: "Aparelho sintético",
                  app_version: "0.1.0",
                  access_expired: false,
                  last_contact_at: "2026-03-16T14:00:00Z",
                  last_received_at: null,
                },
              ]
            : [],
        },
      },
    }),
  );
  await page.route("**/api/v1/comandos", async (rota) => {
    const operacao = rota.request().postDataJSON();
    if (operacao.command !== "encerrarConexaoDeTranscricao") return rota.fallback();
    ativo = false;
    return rota.fulfill({
      json: {
        receipt: {
          contract: "sync/v1",
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: 1,
          change_number: 1,
          recorded_at: "2026-03-16T14:00:00Z",
          conflicts: [],
          last_change: null,
        },
      },
    });
  });
  await app.abrir();
  if (casca === "next") await page.goto("/ajustes/dispositivos");
  else {
    await page.getByRole("link", { name: /minha conta/i }).click();
    await page.locator('a[href="/ajustes/dispositivos"]').click();
  }
  const secao = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Dispositivos", exact: true }) });
  // Uma lista só em Ajustes: o mesmo aparelho não aparece duas vezes (20-854).
  await expect(page.getByRole("heading", { name: "Dispositivos", exact: true })).toHaveCount(1);
  await expect(page.getByText("Aparelho sintético")).toHaveCount(1);
  await expect(secao.getByText("Aparelho sintético")).toBeVisible();
  await secao.getByRole("button", { name: "Encerrar conexão" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    secao.getByText("Encerrar impede novos envios. As transcrições recebidas continuam no Drive."),
  ).toBeVisible();
  await secao.getByRole("button", { name: "Confirmar encerramento" }).click();
  await expect(
    secao.getByText("Conexão encerrada. As transcrições continuam no Drive."),
  ).toBeVisible();
  await expect(secao.getByText("Nenhum dispositivo de transcrição conectado.")).toBeVisible();
});
