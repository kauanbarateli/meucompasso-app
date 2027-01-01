import { expect, test } from "./casca.ts";

const OBJETO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELECAO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TRANSFERENCIA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("Drive no Mac escolhe pela ponte, mostra a fila e esvazia a Lixeira como operação", async ({
  app,
  page,
}, info) => {
  test.skip(
    !["mac-chromium", "mac-webkit"].includes(info.project.name),
    "Usa a ponte simulada do Mac.",
  );
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).waitFor();
  const chamadas = await page.evaluateHandle(
    ({ OBJETO, SELECAO, TRANSFERENCIA }) => {
      type Pedido = { type: string; name?: string; operation?: { command: string } };
      const canal = (
        window as unknown as {
          webkit: { messageHandlers: { ponte: { postMessage(pedido: Pedido): Promise<unknown> } } };
        }
      ).webkit.messageHandlers.ponte;
      const original = canal.postMessage.bind(canal);
      const pedidos: Pedido[] = [];
      let lixeira = true;
      const item = {
        id: OBJETO,
        parent_id: null,
        name: "Documento.pdf",
        kind: "file",
        version: 2,
        origin: "upload",
        media_type: "application/pdf",
        status: "ready",
        modified_at: "2026-12-26T15:00:00.000Z",
        trash_id: OBJETO,
        deleted_at: "2026-12-26T15:00:00.000Z",
        expires_at: "2027-01-25T15:00:00.000Z",
      };
      const sucesso = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
      canal.postMessage = async (pedido) => {
        pedidos.push(structuredClone(pedido));
        if (pedido.type === "consultar" && pedido.name === "drive")
          return sucesso({
            items: lixeira ? [item] : [],
            total_bytes: 42,
            trash_bytes: lixeira ? 42 : 0,
            uploads_available: true,
          });
        if (pedido.type === "escolherArquivos")
          return sucesso([{ id: SELECAO, name: "Novo.pdf", type: "application/pdf", size: 20 }]);
        if (pedido.type === "iniciarEnvio") return sucesso(TRANSFERENCIA);
        if (pedido.type === "estadoDaTransferencia")
          return sucesso({ stage: "enviando", bytes: 10, total: 20 });
        if (pedido.type === "cancelarTransferencia") return sucesso(null);
        if (pedido.type === "enviar" && pedido.operation?.command === "esvaziarLixeiraDoDrive") {
          lixeira = false;
          return { contract: "ponte-mac/v1", ok: true, receipt: { result: "applied" } };
        }
        return original(pedido);
      };
      return pedidos;
    },
    { OBJETO, SELECAO, TRANSFERENCIA },
  );

  await expect(page.getByRole("link", { name: "Abrir Drive", exact: true })).toHaveAttribute(
    "href",
    "/drive",
  );
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await expect(page).toHaveURL(/\/drive$/);
  await page.getByRole("button", { name: "Adicionar arquivo" }).click();
  await expect(page.getByText("Novo.pdf")).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "50");
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.getByText("Novo.pdf")).toHaveCount(0);

  await page.getByRole("link", { name: "Lixeira", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Lixeira" })).toBeVisible();
  await page.getByRole("button", { name: "Esvaziar lixeira" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Esvaziar lixeira" }).click();
  await expect(page.getByText("A lixeira está vazia.")).toBeVisible();
  expect(await chamadas.jsonValue()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "escolherArquivos", multiple: true }),
      expect.objectContaining({ type: "iniciarEnvio", selection_id: SELECAO, parent_id: null }),
      expect.objectContaining({ type: "cancelarTransferencia", transfer_id: TRANSFERENCIA }),
      expect.objectContaining({
        type: "enviar",
        operation: expect.objectContaining({ command: "esvaziarLixeiraDoDrive" }),
      }),
    ]),
  );
});

test("o Painel do Mac mostra os totais do Drive na unidade que se lê", async ({
  app,
  page,
}, info) => {
  test.skip(
    !["mac-chromium", "mac-webkit"].includes(info.project.name),
    "Usa a ponte simulada do Mac.",
  );
  await app.abrir();
  const cartao = page
    .locator(".bloco-registrado")
    .filter({ has: page.getByRole("heading", { name: "Drive", exact: true }) });
  await expect(cartao.getByRole("link", { name: "Abrir Drive", exact: true })).toBeVisible();
  await page.evaluate(() => {
    type Pedido = { type: string; name?: string };
    const canal = (
      window as unknown as {
        webkit: { messageHandlers: { ponte: { postMessage(pedido: Pedido): Promise<unknown> } } };
      }
    ).webkit.messageHandlers.ponte;
    const original = canal.postMessage.bind(canal);
    canal.postMessage = async (pedido) =>
      pedido.type === "consultar" && pedido.name === "drive"
        ? {
            contract: "ponte-mac/v1",
            ok: true,
            data: {
              items: [],
              total_bytes: 2_410_000_000,
              trash_bytes: 4_750_000,
              uploads_available: true,
            },
          }
        : original(pedido);
    window.dispatchEvent(new Event("focus"));
  });
  await expect(cartao).toContainText("2,4 GB usados, 4,8 MB na lixeira");
});
