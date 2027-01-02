import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

test("navega pelo identificador, volta à raiz e recusa arquivo acima de 50 MB", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "Usa a API e a sessão de uma conta sintética.");
  await page.route("**/api/v1/consultas/drive", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    await rota.fulfill({
      response: resposta,
      json: {
        ...corpo,
        data: { ...corpo.data, uploads_available: true },
      },
    });
  });
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Drive", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Nova pasta" }).click();
  await page.getByRole("textbox", { name: "Nome" }).fill("Pós em Design");
  await page.getByRole("button", { name: "Criar pasta" }).click();
  await page.getByRole("link", { name: "Pós em Design" }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === ENDERECOS.drive && /^\?pasta=[0-9a-f-]+$/.test(url.search) && !url.hash,
  );
  const enderecoDaPasta = page.url();
  await expect(page.getByRole("navigation", { name: "Caminho da pasta" })).toContainText(
    "Pós em Design",
  );
  await page.goBack();
  await expect(page).toHaveURL(ENDERECOS.drive);
  await expect(page.getByRole("link", { name: "Pós em Design" })).toBeVisible();
  const pastas = page.locator(".drive-principal > .bloco").filter({
    has: page.getByRole("heading", { name: "Pastas", exact: true }),
  });
  await expect(pastas).toHaveCount(1);
  // As colunas (conteúdo e espaço usado) ocupam a largura toda, abaixo do cabeçalho.
  const colunas = await page.locator(".drive > .drive-colunas").boundingBox();
  const bloco = await pastas.boundingBox();
  expect(colunas?.x).toBe(96 + 34);
  expect(bloco?.x).toBe(96 + 34);
  // As seções e a pesquisa do Gmail ficam entre o cabeçalho e as pastas.
  const cabecalho = await page.locator(".drive-cabecalho").boundingBox();
  expect(cabecalho).not.toBeNull();
  expect(bloco?.y).toBeGreaterThanOrEqual((cabecalho?.y ?? 0) + (cabecalho?.height ?? 0));
  expect(colunas?.width).toBe(1156);
  const capturar = async (estado: string) => {
    if (process.env.CAPTURAS !== "1") return;
    const anterior = page.viewportSize();
    for (const tema of ["claro", "grafite"] as const) {
      await page.evaluate(
        (modo) => document.documentElement.setAttribute("data-mc-theme", modo),
        tema,
      );
      for (const largura of [1440, 768, 320]) {
        await page.setViewportSize({ width: largura, height: 900 });
        await capturarParaAprovacao(page, {
          ticket: "MC21-01",
          titulo: "Drive",
          tela: "drive",
          estado,
          tema,
          largura,
        });
      }
    }
    if (anterior) await page.setViewportSize(anterior);
  };
  const acoes = page.getByLabel("Ações de Pós em Design");
  await acoes.click();
  await page.getByRole("button", { name: "Mover", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Mover" })).toBeVisible();
  await expect(
    page.getByRole("radio", { name: "Pós em Design — dentro do próprio caminho" }),
  ).toBeDisabled();
  await capturar("mover");
  await page.keyboard.press("Escape");
  await acoes.click();
  await page.getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Excluir" })).toBeVisible();
  await capturar("excluir");
  await page
    .getByRole("dialog", { name: "Excluir" })
    .getByRole("button", { name: "Excluir" })
    .click();
  await expect(page.getByText("Item enviado para a lixeira.")).toBeVisible();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByRole("link", { name: "Pós em Design" })).toBeVisible();
  const pedidos: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().includes("/api/v1/arquivos/pedir")) pedidos.push(pedido.url());
  });
  await page.locator('input[aria-label="Adicionar arquivo"]').evaluate((elemento) => {
    const input = elemento as HTMLInputElement;
    const arquivos = new DataTransfer();
    arquivos.items.add(
      new File([new Uint8Array(50_000_001)], "grande.pdf", { type: "application/pdf" }),
    );
    input.files = arquivos.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "O tamanho máximo por arquivo é 50 MB." }),
  ).toBeVisible();
  expect(pedidos).toHaveLength(0);
  await capturar("falha-de-envio");
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.context().clearCookies();
  await app.abrir();
  await page.goto(enderecoDaPasta);
  await expect(page.getByText("Esta pasta não está disponível.")).toBeVisible();
  await expect(page.getByText("Pós em Design")).toHaveCount(0);
});

test("o resumo do Drive usa unidades decimais no Painel", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "O pacote do Mac tem outro cartão.");
  let total = 2_410_000_000;
  let lixeira = 4_750_000;
  await page.route("**/api/v1/consultas/drive", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    await rota.fulfill({
      response: resposta,
      json: { ...corpo, data: { ...corpo.data, total_bytes: total, trash_bytes: lixeira } },
    });
  });
  await app.abrir();
  const cartao = page
    .locator(".bloco-registrado")
    .filter({ has: page.getByRole("heading", { name: "Drive", exact: true }) });
  await expect(cartao).toContainText("2,4 GB usados, 4,8 MB na lixeira");
  total = 1500;
  lixeira = 0;
  await page.reload();
  await expect(cartao).toContainText("1,5 KB usados, 0 KB na lixeira");
});
