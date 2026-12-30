// Origem: sonda da revisão REV-DRIVE-MAC, adaptada como regressão deste ticket.
import { expect, test } from "./casca.ts";

const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELECOES = ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc"];
const ENVIOS = ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", "cccccccc-cccc-4ccc-8ccc-cccccccccccd"];

test("sonda: trocar de tela durante o envio", async ({ app, page }, info) => {
  test.skip(info.project.name !== "mac-chromium", "Só a ponte simulada do Mac.");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).waitFor();
  const pedidos = await page.evaluateHandle(
    ({ ITEM, SELECOES, ENVIOS }) => {
      type Pedido = { type: string; name?: string; transfer_id?: string; selection_id?: string };
      const canal = (
        window as unknown as {
          webkit: { messageHandlers: { ponte: { postMessage(p: Pedido): Promise<unknown> } } };
        }
      ).webkit.messageHandlers.ponte;
      const original = canal.postMessage.bind(canal);
      const vistos: Pedido[] = [];
      let registrado = false;
      const ok = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
      canal.postMessage = async (p) => {
        vistos.push(structuredClone(p));
        if (p.type === "consultar" && p.name === "drive")
          return ok({
            items: registrado
              ? [
                  {
                    id: ITEM,
                    parent_id: null,
                    name: "Primeiro.pdf",
                    kind: "file",
                    version: 1,
                    origin: "upload",
                    media_type: null,
                    status: "pending",
                    modified_at: "2026-12-26T15:00:00.000Z",
                    trash_id: null,
                    deleted_at: null,
                    expires_at: null,
                  },
                ]
              : [],
            total_bytes: 0,
            trash_bytes: 0,
            uploads_available: true,
          });
        if (p.type === "escolherArquivos")
          return ok(
            SELECOES.map((id, i) => ({
              id,
              name: ["Primeiro.pdf", "Segundo.pdf"][i],
              type: "application/pdf",
              size: 20,
            })),
          );
        if (p.type === "iniciarEnvio") {
          registrado = true;
          return ok(ENVIOS[SELECOES.indexOf(p.selection_id ?? "")]);
        }
        // O primeiro segue enviando; o segundo ainda espera a vaga e não foi registrado.
        if (p.type === "estadoDaTransferencia")
          return ok(
            p.transfer_id === ENVIOS[0]
              ? { stage: "enviando", bytes: 10, total: 20, object_id: ITEM }
              : { stage: "aguardando", bytes: 0, total: 20 },
          );
        return original(p);
      };
      return vistos;
    },
    { ITEM, SELECOES, ENVIOS },
  );
  const lista = page.getByRole("list", { name: "Envios" });
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Adicionar arquivo" }).click();
  await expect(page.getByRole("progressbar").first()).toBeVisible();
  await page.waitForTimeout(1500);
  console.log("SONDA antes de sair:", JSON.stringify(await lista.innerText()));
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await page.waitForTimeout(500);
  const ate = (await pedidos.jsonValue()).length;
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.waitForTimeout(1500);
  console.log("SONDA depois de voltar:", JSON.stringify(await lista.innerText()));
  console.log(
    "SONDA pedidos do Drive depois de sair:",
    JSON.stringify((await pedidos.jsonValue()).slice(ate).map((p) => p.type)),
  );
  const tipos = (await pedidos.jsonValue()).map((p) => p.type);
  console.log("SONDA o app foi avisado para parar?", tipos.includes("cancelarTransferencia"));
  await expect(page.getByRole("progressbar"), "os dois envios continuam visíveis").toHaveCount(2);
  await expect(page.getByText("Segundo.pdf")).toBeVisible();
  await expect(page.getByText("Envio interrompido")).toHaveCount(0);
});
