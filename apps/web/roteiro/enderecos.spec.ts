import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

test("endereços desconhecidos respondem 404 e oferecem retorno, com ou sem sessão", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "Os códigos HTTP são da casca web.");
  for (const temSessao of [false, true]) {
    if (temSessao) {
      await app.abrir();
      const conhecida = await page.goto(ENDERECOS.tarefas, { waitUntil: "domcontentloaded" });
      expect(conhecida?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeVisible();
    }
    const resposta = await page.goto("/destino-sintetico-inexistente", {
      waitUntil: "domcontentloaded",
    });
    expect(resposta?.status()).toBe(404);
    await expect(page.getByRole("link", { name: /voltar|início|painel/i }).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("destino-sintetico-inexistente");
    for (const caminho of [
      "/api",
      "/api/sintetico-inexistente",
      "/api/v1/sintetico-inexistente",
      "/api/v1/consultas/sintetico-inexistente",
    ]) {
      for (const metodo of ["GET", "POST"]) {
        const api = await page.request.fetch(caminho, { method: metodo, maxRedirects: 0 });
        expect(api.status(), `${metodo} ${caminho}`).toBe(404);
        expect(api.headers()["content-type"]).toContain("application/json");
        expect(api.headers().location).toBeUndefined();
        const json = await api.json();
        expect(JSON.stringify(json)).not.toContain("sintetico-inexistente");
      }
    }
  }
});
