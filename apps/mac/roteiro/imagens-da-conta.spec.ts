import { expect, type Page, test } from "@playwright/test";

const IMAGEM = "11111111-1111-4111-8111-111111111111";
const SELECAO = "22222222-2222-4222-8222-222222222222";
const TRANSFERENCIA = "33333333-3333-4333-8333-333333333333";

/** Simula só a ponte nativa: a página continua enviando os comandos pelo serviço em memória. */
async function instalarPonte(page: Page) {
  await page.evaluate(
    ({ imagem, selecao, transferencia }) => {
      const janela = window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage(pedido: Record<string, unknown>): Promise<unknown> };
          };
        };
        pedidosDeImagem: Record<string, unknown>[];
      };
      const ponte = janela.webkit.messageHandlers.ponte;
      const original = ponte.postMessage.bind(ponte);
      janela.pedidosDeImagem = [];
      let capa = { image_id: null as string | null, focus_x: 5000, focus_y: 5000 };
      let versao = 1;
      ponte.postMessage = async (pedido) => {
        if (
          [
            "escolherImagem",
            "recortarImagem",
            "estadoDaTransferencia",
            "descartarImagem",
            "cancelarTransferencia",
            "lerImagem",
          ].includes(String(pedido.type)) ||
          pedido.action === "capaGuardar"
        )
          janela.pedidosDeImagem.push(structuredClone(pedido));
        const ok = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
        if (pedido.type === "escolherImagem")
          return ok({
            id: selecao,
            width: 1600,
            height: 800,
            thumbnail: "data:image/jpeg;base64,/9j/2Q==",
          });
        if (pedido.type === "recortarImagem") return ok(transferencia);
        if (pedido.type === "estadoDaTransferencia")
          return ok({ stage: "concluida", bytes: 1, total: 1, object_id: imagem });
        if (pedido.type === "lerImagem") return ok("data:image/jpeg;base64,/9j/2Q==");
        if (
          pedido.type === "descartarImagem" ||
          pedido.type === "cancelarTransferencia" ||
          pedido.action === "capaGuardar"
        )
          return ok(null);
        if (
          pedido.type === "consultar" &&
          pedido.name === "capaDoPainel" &&
          !window.ponteSimulada.semInternet
        )
          return ok({
            id: "00000000-0000-4000-8000-000000000001",
            version: versao,
            cover: capa,
            photo_available: window.memoria.armazenamentoDeProva !== "desligado",
          });
        if (pedido.type === "enviar") {
          const operacao = pedido.operation as {
            command?: string;
            operation_id: string;
            entity_id: string;
            changes: { cover: { next: typeof capa } };
          };
          if (operacao.command === "alterarCapaDoPainel") {
            capa = operacao.changes.cover.next;
            versao++;
            return {
              contract: "ponte-mac/v1",
              ok: true,
              receipt: {
                operation_id: operacao.operation_id,
                entity_id: operacao.entity_id,
                result: "applied",
                version: versao,
                code: null,
                message: null,
              },
            };
          }
        }
        return original(pedido);
      };
    },
    { imagem: IMAGEM, selecao: SELECAO, transferencia: TRANSFERENCIA },
  );
}

async function pedidos(page: Page) {
  return page.evaluate(
    () => (window as unknown as { pedidosDeImagem: Record<string, unknown>[] }).pedidosDeImagem,
  );
}

test("a capa usa recorte nativo e guarda a miniatura sem enviar bytes da página", async ({
  page,
}) => {
  await page.goto("/");
  await instalarPonte(page);
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.getByRole("button", { name: "Escolher imagem do Painel" }).click();
  const janela = page.getByRole("dialog", { name: "Imagem do Painel" });
  await janela.getByRole("button", { name: "Escolher imagem JPEG ou PNG" }).click();
  await janela.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(janela).toBeHidden();
  const vistos = await pedidos(page);
  expect(vistos.find((p) => p.type === "recortarImagem")).toMatchObject({
    selection_id: SELECAO,
    purpose: "capa_painel",
  });
  expect(vistos.find((p) => p.action === "capaGuardar")).toMatchObject({
    image_id: IMAGEM,
    transfer_id: TRANSFERENCIA,
  });
  expect(vistos.every((p) => !("bytes" in p))).toBe(true);
});

test("a foto usa o mesmo seletor e associa somente o envio concluído", async ({ page }) => {
  await page.goto("/");
  await instalarPonte(page);
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const janela = page.getByRole("dialog", { name: "Editar perfil" });
  await janela.getByRole("button", { name: "Alterar foto" }).click();
  await janela.getByRole("button", { name: "Escolher imagem JPEG ou PNG" }).click();
  await janela.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(janela.getByRole("button", { name: "Alterar foto" })).toBeVisible();
  const vistos = await pedidos(page);
  expect(vistos.find((p) => p.type === "recortarImagem")).toMatchObject({
    selection_id: SELECAO,
    purpose: "foto_perfil",
  });
  expect(vistos.every((p) => !("bytes" in p))).toBe(true);
});

test("sem armazenamento ou sem internet, o envio some e a foto enviada continua removível", async ({
  page,
}) => {
  await page.goto("/");
  await instalarPonte(page);
  await page.getByRole("link", { name: /Minha conta/ }).click();
  const abrir = page.getByRole("button", { name: "Editar perfil e foto" });
  await abrir.click();
  const janela = page.getByRole("dialog", { name: "Editar perfil" });
  const alterar = janela.getByRole("button", { name: "Alterar foto" });
  const remover = janela.getByRole("button", { name: "Remover foto" });
  await alterar.click();
  await janela.getByRole("button", { name: "Escolher imagem JPEG ou PNG" }).click();
  await janela.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(remover).toBeVisible();
  await expect(alterar).toBeVisible();
  await janela.getByRole("button", { name: "Cancelar" }).click();

  // Sem internet o app não sabe se há armazenamento, e a cópia deste Mac não responde por ele.
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
  });
  await abrir.click();
  await expect(remover).toBeVisible();
  await expect(alterar).toHaveCount(0);
  await janela.getByRole("button", { name: "Cancelar" }).click();

  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
    window.memoria.armazenamentoDeProva = "desligado";
  });
  await abrir.click();
  await expect(remover).toBeVisible();
  await expect(alterar).toHaveCount(0);
  await remover.click();
  await expect(janela.getByRole("heading", { name: "Remover a foto?" })).toBeVisible();
  await remover.click();
  await expect(remover).toHaveCount(0);
  await expect(janela.getByLabel("Nome de exibição")).toBeFocused();
});
