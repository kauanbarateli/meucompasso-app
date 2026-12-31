// capturas: mc30-01ms55antes --project=next
import { expect, test } from "@playwright/test";
import { criarConta, entrar } from "./casca.ts";
import { abrirServico, botao, registrar } from "./imagens-privadas.ts";

let com: Awaited<ReturnType<typeof abrirServico>> | undefined;
let sem: typeof com;
test.skip(process.env.CAPTURAS !== "1", "Somente na rodada de capturas.");
test.beforeEach(async ({ browserName: _ }, info) => {
  test.skip(info.project.name !== "next", "Este roteiro usa o site compilado.");
  test.setTimeout(150_000);
});
test.afterAll(async () => {
  await com?.parar();
  await sem?.parar();
});
test.use({
  baseURL: async ({ browserName: _ }, usar) => {
    com ??= await abrirServico(true);
    await usar(com.origem);
  },
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});

test("site · verifica a entrada de Ajustes sem armazenamento", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Falta o serviço.");
  sem ??= await abrirServico(false);
  const page = await browser.newPage({
    baseURL: sem.origem,
    locale: "pt-BR",
    viewport: { width: 1440, height: 900 },
  });
  try {
    await entrar(page, await criarConta());
    await page.getByRole("link", { name: /Minha conta/ }).click();
    await expect(page.getByRole("heading", { name: "Imagem do Painel" })).toBeVisible();
    const controle = botao(page, "Escolher imagem do Painel");
    await page.getByRole("heading", { name: "Imagem do Painel" }).scrollIntoViewIfNeeded();
    await registrar(page, "site-ajustes-antes", true);
    await expect(controle).toBeEnabled();
  } finally {
    await page.close();
  }
});
