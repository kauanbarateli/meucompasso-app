import { expect, type Page, test } from "@playwright/test";

const rota = "/api/v1/capas/240727";
// Mesmo PNG de 2 por 3 do ensaio da rota em CapaDoLivroNaCascaTests.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGNocFAAIgYUCgA5dQVB6juf/wAAAABJRU5ErkJggg==",
  "base64",
);

async function preparar(page: Page, sinal: boolean, capa = rota) {
  await page.addInitScript(
    ({ sinal, capa }) => {
      if (sinal) Object.defineProperty(globalThis, "__capaRealNoMac", { value: true });
      const livro = {
        id: "01990000-0000-7000-8000-000000000049",
        version: 1,
        title: "A casa das marés",
        author: "Elisa Fontes",
        edition: null,
        page_count: 240,
        cover_id: 240727,
        capa,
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
    { sinal, capa },
  );
}

test("a capa do livro no Mac usa a rota local e a gravura mantém o espaço na falha", async ({
  page,
}) => {
  await preparar(page, true);
  let status = 200;
  await page.route("**/api/v1/capas/**", (pedido) => {
    expect(pedido.request().method()).toBe("GET");
    expect(new URL(pedido.request().url()).pathname).toBe(rota);
    return pedido.fulfill(status === 200 ? { contentType: "image/png", body: png } : { status });
  });
  await page.goto("/");
  const capa = page.locator(".biblioteca-painel .biblioteca-impressao");
  const foto = capa.locator("img");
  await expect(foto).toHaveAttribute("src", rota);
  await expect(foto).toBeVisible();
  const tamanho = () => capa.evaluate((e) => [e.clientWidth, e.clientHeight]);
  const comFoto = await tamanho();
  for (status of [401, 404, 503]) {
    await page.reload();
    await expect.poll(() => foto.evaluate((img: HTMLImageElement) => img.complete)).toBe(true);
    await expect(foto).toBeHidden();
    await expect(capa.locator("svg")).toBeVisible();
    expect(await tamanho()).toEqual(comFoto);
  }
});

for (const [motivo, sinal, endereco] of [
  ["sem o sinal", false, rota],
  ["com outro identificador", true, "/api/v1/capas/42"],
  ["com parâmetro", true, `${rota}?x=1`],
] as const) {
  test(`o Mac mostra a gravura do livro sem pedir a imagem ${motivo}`, async ({ page }) => {
    await preparar(page, sinal, endereco);
    const pedidos: string[] = [];
    await page.route("**/api/v1/capas/**", (pedido) => {
      pedidos.push(pedido.request().url());
      return pedido.abort();
    });
    await page.goto("/");
    const capa = page.locator(".biblioteca-painel .biblioteca-impressao");
    await expect(capa.locator("svg")).toBeVisible();
    await expect(capa.locator("img")).toHaveCount(0);
    expect(pedidos).toEqual([]);
  });
}
