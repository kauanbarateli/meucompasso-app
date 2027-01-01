import { expect, type Page, test } from "@playwright/test";

const LIVRO = "01990000-0000-7000-8000-000000000058";
const FOTO = "11111111-1111-4111-8111-111111111111";
const SELECAO = "22222222-2222-4222-8222-222222222222";
const TRANSFERENCIA = "33333333-3333-4333-8333-333333333333";
// Imagem fictícia de 2 por 3, que o navegador abre de verdade.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGNocFAAIgYUCgA5dQVB6juf/wAAAABJRU5ErkJggg==";

/** Um livro sintético e, atrás da ponte simulada, só o que é nativo. */
async function preparar(page: Page, foto: string | null) {
  await page.addInitScript(
    ({ id, foto }) => {
      const livro = {
        id,
        version: 1,
        title: "A casa das marés",
        author: "Elisa Fontes",
        edition: null,
        page_count: 240,
        cover_id: null,
        capa: null,
        photo_id: foto,
        pending_photo_id: null,
      };
      sessionStorage.setItem(
        "roteiro",
        JSON.stringify({
          fuso: "America/Sao_Paulo",
          tarefas: [],
          habitos: [],
          recibos: {},
          biblioteca: { livros: [livro], registros: [] },
        }),
      );
    },
    { id: LIVRO, foto },
  );
  await page.goto("/");
  await page.evaluate(
    ({ png, selecao, transferencia, foto }) => {
      const janela = window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage(pedido: Record<string, unknown>): Promise<unknown> };
          };
        };
        pedidosDeImagem: Record<string, unknown>[];
        semFotoGuardada: boolean;
      };
      const ponte = janela.webkit.messageHandlers.ponte;
      const original = ponte.postMessage.bind(ponte);
      janela.pedidosDeImagem = [];
      janela.semFotoGuardada = false;
      ponte.postMessage = async (pedido) => {
        const ok = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
        const respostas: Record<string, unknown> = {
          escolherImagem: { id: selecao, width: 800, height: 1200, thumbnail: png },
          recortarImagem: transferencia,
          estadoDaTransferencia: { stage: "concluida", bytes: 1, total: 1, object_id: foto },
          lerImagem: png,
          descartarImagem: null,
          cancelarTransferencia: null,
        };
        const tipo = String(pedido.type);
        if (!(tipo in respostas)) return original(pedido);
        janela.pedidosDeImagem.push(structuredClone(pedido));
        // O que o app responde sem internet quando nunca viu a foto.
        if (tipo === "lerImagem" && janela.semFotoGuardada)
          return {
            contract: "ponte-mac/v1",
            ok: false,
            error: { code: "sem_internet", message: "Sem conexão." },
          };
        return ok(respostas[tipo]);
      };
    },
    { png: PNG, selecao: SELECAO, transferencia: TRANSFERENCIA, foto: FOTO },
  );
}

async function abrir(page: Page, destino: string) {
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: destino, exact: true }).click();
}

async function pedidos(page: Page) {
  return page.evaluate(
    () => (window as unknown as { pedidosDeImagem: Record<string, unknown>[] }).pedidosDeImagem,
  );
}

test("a foto do livro vem do app, e a que ele não tem deixa a capa ilustrada", async ({ page }) => {
  await preparar(page, FOTO);
  await abrir(page, "Biblioteca");
  const capa = page.locator(".biblioteca-impressao").first();
  await expect(capa.locator("img[data-pronta=true]")).toHaveAttribute("src", PNG);
  const tamanho = () => capa.evaluate((e) => [e.clientWidth, e.clientHeight]);
  const comFoto = await tamanho();
  expect((await pedidos(page)).find((p) => p.type === "lerImagem")).toMatchObject({
    object_id: FOTO,
  });

  await abrir(page, "Painel");
  await page.evaluate(() => {
    (window as unknown as { semFotoGuardada: boolean }).semFotoGuardada = true;
    (window as unknown as { pedidosDeImagem: unknown[] }).pedidosDeImagem.length = 0;
  });
  await abrir(page, "Biblioteca");
  await expect
    .poll(async () => (await pedidos(page)).some((p) => p.type === "lerImagem"))
    .toBe(true);
  await expect(capa.locator("svg")).toBeVisible();
  await expect(capa.locator("img")).toHaveCount(0);
  expect(await tamanho()).toEqual(comFoto);
});

test("enviar a foto pede o recorte ao app e não passa bytes pela página", async ({ page }) => {
  await preparar(page, null);
  await abrir(page, "Biblioteca");
  await page.getByRole("button", { name: "Editar A casa das marés" }).click();
  const edicao = page.getByRole("dialog", { name: "Editar obra" });
  await edicao.getByRole("button", { name: "Enviar uma foto" }).click();
  const recorte = page.getByRole("dialog", { name: "Recortar foto da capa" });
  await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
  await expect(recorte).toBeHidden();
  await expect(edicao.getByText("Foto própria")).toBeVisible();
  await edicao.getByRole("button", { name: "Salvar" }).click();
  await expect(edicao).toBeHidden();
  const vistos = await pedidos(page);
  expect(vistos.find((p) => p.type === "recortarImagem")).toMatchObject({
    selection_id: SELECAO,
    purpose: "capa_livro",
    book: { id: LIVRO, version: 1, photo_id: null, pending_photo_id: null },
  });
  expect(vistos.every((p) => !("bytes" in p))).toBe(true);
});

for (const falha of [false, true])
  test(`foto ao criar o livro${falha ? ", com recusa no envio e nova tentativa" : ""}`, async ({
    page,
  }) => {
    await preparar(page, null);
    await page.evaluate((falhar) => {
      const janela = window as unknown as {
        retomadas: number;
        webkit: {
          messageHandlers: {
            ponte: { postMessage(pedido: Record<string, unknown>): Promise<unknown> };
          };
        };
      };
      const ponte = janela.webkit.messageHandlers.ponte;
      const antes = ponte.postMessage.bind(ponte);
      janela.retomadas = 0;
      ponte.postMessage = async (pedido) => {
        if (pedido.type === "iniciarEnvio") {
          janela.retomadas++;
          return { contract: "ponte-mac/v1", ok: true, data: pedido.transfer_id };
        }
        if (falhar && pedido.type === "estadoDaTransferencia" && !janela.retomadas)
          return {
            contract: "ponte-mac/v1",
            ok: true,
            data: {
              stage: "falhou",
              bytes: 0,
              total: 1,
              error: { code: "recusa", message: "O serviço recusou o envio." },
            },
          };
        return antes(pedido);
      };
    }, falha);
    await abrir(page, "Biblioteca");
    await page.getByRole("button", { name: "Adicionar livro" }).first().click();
    const janela = page.getByRole("dialog", { name: "Adicionar livro" });
    await janela.getByLabel("Título").fill("Mar aberto");
    await janela.getByRole("button", { name: "Enviar uma foto" }).click();
    const recorte = page.getByRole("dialog", { name: "Recortar foto da capa" });
    await recorte.getByRole("button", { name: "Aplicar recorte" }).click();
    await expect(recorte).toBeHidden();
    await expect(janela.getByText("Foto própria")).toBeVisible();
    await janela.getByRole("button", { name: "Adicionar ao painel" }).click();
    if (falha) {
      await expect(janela.getByText(/Livro adicionado com a capa ilustrada/)).toBeVisible();
      await janela.getByRole("button", { name: "Tentar de novo" }).click();
    }
    await expect(janela).toBeHidden();
    await expect(page.getByRole("button", { name: "Editar Mar aberto" })).toHaveCount(1);
    expect(
      await page.evaluate(() => (window as unknown as { retomadas: number }).retomadas),
    ).toBe(falha ? 1 : 0);
    const recortes = (await pedidos(page)).filter((p) => p.type === "recortarImagem");
    expect(recortes).toHaveLength(1);
    expect((recortes[0]?.book as { id: string }).id).not.toBe(LIVRO);
    expect(recortes[0]).toMatchObject({
      selection_id: SELECAO,
      purpose: "capa_livro",
      book: { photo_id: null, pending_photo_id: null },
    });
  });
