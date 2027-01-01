import { expect, test } from "./casca.ts";

const CONTA = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a21";
test("o Mac mostra como texto o corpo hostil da mensagem", async ({ app, page }, info) => {
  test.skip(
    !["mac-chromium", "mac-webkit"].includes(info.project.name),
    "Usa a ponte simulada do Mac.",
  );
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).waitFor();
  await page.evaluate((conta) => {
    type Pedido = { type: string; name?: string };
    const canal = (
      window as unknown as {
        webkit: { messageHandlers: { ponte: { postMessage(pedido: Pedido): Promise<unknown> } } };
      }
    ).webkit.messageHandlers.ponte;
    const original = canal.postMessage.bind(canal);
    const sucesso = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
    canal.postMessage = async (pedido) => {
      if (pedido.type === "consultar" && pedido.name === "drive")
        return sucesso({ items: [], total_bytes: 0, trash_bytes: 0, uploads_available: true });
      if (pedido.type === "consultar" && pedido.name === "pesquisarGmail")
        return sucesso({
          disponivel: true,
          resultados: [
            {
              conta,
              nome: "Conta sintética",
              falha: null,
              mensagens: [
                {
                  id: "msg",
                  assunto: "Mensagem sintética",
                  remetente: "pessoa@example.invalid",
                  data: "2026-12-01",
                  anexos: [],
                },
              ],
            },
          ],
        });
      if (pedido.type === "consultar" && pedido.name === "mensagemGmail")
        return sucesso({
          assunto: "Mensagem sintética",
          remetente: "pessoa@example.invalid",
          data: "2026-12-01",
          documento: '<img src="https://rastreador.invalid/p" onerror="alert(1)">Texto sintético',
          links: [],
          anexos: [],
        });
      return original(pedido);
    };
  }, CONTA);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Pesquisar", exact: true }).click();
  await page.getByRole("button", { name: "Mensagem sintética" }).click();
  const mensagem = page.getByRole("region", { name: "Mensagem" });
  await expect(mensagem.locator("pre")).toContainText("Texto sintético");
  await expect(mensagem.locator("img, iframe, script")).toHaveCount(0);
});
