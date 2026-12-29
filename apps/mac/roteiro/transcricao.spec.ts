import { expect, test } from "@playwright/test";
import { abrirDestino } from "../../web/roteiro/abrir-destino.ts";

const id = "00000000-0000-4000-8000-000000000101";

test("lê transcrição na casca do Mac e informa a falta de internet", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate((identificador) => {
    window.memoria.drive = {
      total_bytes: 0,
      trash_bytes: 0,
      uploads_available: true,
      items: [
        {
          id: identificador,
          name: "Reunião sintética curta",
          kind: "file",
          parent_id: null,
          version: 1,
          origin: "timbro",
          media_type: "application/json",
          status: "ready",
          modified_at: "2026-03-16T14:00:00Z",
          trash_id: null,
          deleted_at: null,
          expires_at: null,
        },
      ],
    };
  }, id);
  await abrirDestino(page, "/drive");
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reunião sintética curta" })).toBeVisible();
  await expect(page.getByText("<script>texto sintético</script>", { exact: true })).toBeVisible();
  await expect(page.locator(".transcricao-conteudo script")).toHaveCount(0);
  await expect(page.getByText("Voz incerta")).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText("Conecte-se à internet para acessar o Drive no Mac.")).toBeVisible();
  await expect(page.getByText("<script>texto sintético</script>", { exact: true })).toHaveCount(0);
  await context.setOffline(false);
});
