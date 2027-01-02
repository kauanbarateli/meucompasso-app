import { expect, type Page, test } from "@playwright/test";

const PROJETO = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01";
const CAPA = "11111111-1111-4111-8111-111111111111";
const SELECAO = "22222222-2222-4222-8222-222222222222";
const TRANSFERENCIA = "33333333-3333-4333-8333-333333333333";

/** Um projeto com capa e, atrás da ponte simulada, só o que é nativo. */
async function preparar(page: Page) {
  await page.goto("/");
  await page.evaluate(
    ({ id, capa, selecao, transferencia }) => {
      const projeto = {
        id,
        version: 3,
        nome: "Projeto sintético",
        arquivado: false,
        capa_id: capa,
        capa_pendente_id: null,
        folhas: [],
        progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
        proxima: null,
      };
      window.memoria.projetosDeProva = { hoje: "2026-03-16", projetos: [projeto], entregas: [] };
      window.memoria.projetoDeProva = {
        hoje: "2026-03-16",
        projeto: { ...projeto, inicio: "2026-03-16" },
        tarefas: [],
        semProjeto: [],
      };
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
      ponte.postMessage = async (pedido) => {
        const ok = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
        const respostas: Record<string, unknown> = {
          escolherImagem: {
            id: selecao,
            width: 1600,
            height: 800,
            thumbnail: "data:image/jpeg;base64,/9j/2Q==",
          },
          recortarImagem: transferencia,
          estadoDaTransferencia: { stage: "concluida", bytes: 1, total: 1, object_id: capa },
          lerImagem: "data:image/jpeg;base64,/9j/2Q==",
          descartarImagem: null,
          cancelarTransferencia: null,
        };
        const tipo = String(pedido.type);
        if (!(tipo in respostas)) return original(pedido);
        janela.pedidosDeImagem.push(structuredClone(pedido));
        return ok(respostas[tipo]);
      };
    },
    { id: PROJETO, capa: CAPA, selecao: SELECAO, transferencia: TRANSFERENCIA },
  );
  await page.locator('nav a[href="/projetos"]').first().click();
}

async function pedidos(page: Page) {
  return page.evaluate(
    () => (window as unknown as { pedidosDeImagem: Record<string, unknown>[] }).pedidosDeImagem,
  );
}

test("a capa aparece na lista e a troca não manda bytes pela página", async ({ page }) => {
  await preparar(page);
  await expect(page.locator(".projetos-pasta-capa img").first()).toBeVisible();
  await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await expect(page.getByText("se escolhe no navegador")).toHaveCount(0);
  await page.getByRole("button", { name: "Escolher capa" }).click();
  const janela = page.getByRole("dialog");
  await janela.getByRole("button", { name: "Escolher imagem JPEG ou PNG" }).click();
  await janela.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(janela).toBeHidden();
  const vistos = await pedidos(page);
  expect(vistos.find((p) => p.type === "lerImagem")).toMatchObject({ object_id: CAPA });
  expect(vistos.find((p) => p.type === "recortarImagem")).toMatchObject({
    selection_id: SELECAO,
    purpose: "capa_projeto",
    project: { id: PROJETO, version: 3, cover_id: CAPA, pending_cover_id: null },
  });
  expect(vistos.every((p) => !("bytes" in p))).toBe(true);
});

test("sem armazenamento some Escolher capa, e a capa guardada continua removível", async ({
  page,
}) => {
  await preparar(page);
  await page.evaluate(() => {
    window.memoria.armazenamentoDeProva = "desligado";
  });
  await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
  await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
  await expect(page.getByRole("button", { name: "Remover capa" })).toBeEnabled();
  // A ausência só vale depois de a leitura do sinal ter tido tempo de voltar.
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "Escolher capa" })).toHaveCount(0);
});
