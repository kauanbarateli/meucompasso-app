// capturas: MC07-01 --project=next
/** As janelas e a página da captura, nos dois temas, para a conferência visual. */
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const temas = ["claro", "grafite"] as const;
const larguras = [1440, 768, 320] as const;
const LONGO =
  "Revisar o contrato sintético antes de sexta, conferir os prazos combinados e anotar as dúvidas para a próxima conversa";

type Achado = { onde: string; problemas: Awaited<ReturnType<typeof auditarPagina>> };

/** O mesmo estado nos dois temas e nas três larguras. */
async function fotografar(page: Page, nome: string, achados: Achado[], ticket = "MC07-01") {
  for (const tema of temas) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    await page.evaluate(
      (modo) => document.documentElement.setAttribute("data-mc-theme", modo),
      tema,
    );
    for (const largura of larguras) {
      await page.setViewportSize({ width: largura, height: largura === 320 ? 740 : 900 });
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth), `${nome} ${largura}`)
        .toBe(largura);
      await capturarParaAprovacao(
        page,
        { ticket, titulo: "Captura", tela: "captura", estado: nome, tema, largura },
        { style: "nextjs-portal { display: none; }" },
      );
      achados.push({ onde: `${nome} ${tema} ${largura}`, problemas: await auditarPagina(page) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("capturas da captura", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  test.skip(casca !== "next", "A captura grava no serviço.");
  test.setTimeout(90_000);
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  const achados: Achado[] = [];
  const janela = page.getByRole("dialog", { name: "Capturar" });
  const campo = janela.getByLabel("O que você quer guardar?");
  const salvar = janela.getByRole("button", { name: "Salvar" });
  await app.abrir();
  await fotografar(page, "painel", achados);

  await page.getByRole("button", { name: "Capturar" }).click();
  await fotografar(page, "janela-vazia", achados);
  await campo.fill(LONGO);
  await janela.getByRole("button", { name: "Escolher destino" }).click();
  await fotografar(page, "janela-destinos", achados);
  await janela.getByRole("button", { name: "Conta a pagar" }).click();
  await expect(janela.getByLabel("Nome da conta")).toBeVisible();
  await fotografar(page, "conta-a-pagar", achados, "MC08");
  await janela.getByLabel("Nome da conta").clear();
  await salvar.click();
  await expect(janela.getByText("Preencha: Nome da conta.")).toBeVisible();
  await fotografar(page, "conta-a-pagar-erro-nome", achados, "MC08");
  await janela.getByLabel("Nome da conta").fill("Conta sintética");
  await salvar.click();
  await expect(janela.getByText("Preencha: Valor em R$.")).toBeVisible();
  await fotografar(page, "conta-a-pagar-erro-valor", achados, "MC08");
  await janela.getByLabel("Valor em R$").fill("0,01");
  await salvar.click();
  await expect(janela.getByText("Preencha: Vencimento.")).toBeVisible();
  await fotografar(page, "conta-a-pagar-erro-vencimento", achados, "MC08");
  await janela.getByRole("button", { name: "Destino: Conta a pagar" }).click();
  await janela.getByRole("button", { name: "Livro" }).click();
  await fotografar(page, "janela-livro", achados);
  await janela.getByRole("button", { name: "Sem destino" }).click();
  await janela.getByRole("button", { name: "Fechar" }).click();
  await fotografar(page, "janela-descarte", achados);
  await janela.getByRole("button", { name: "Continuar escrevendo" }).click();
  await salvar.click();
  await expect(janela).toHaveCount(0);
  await fotografar(page, "aviso", achados);

  await page.getByRole("button", { name: /^Pendentes/ }).click();
  await expect(page.getByRole("region", { name: "Pendentes" })).toBeVisible();
  await fotografar(page, "pendentes", achados);
  await page.getByRole("button", { name: "Arquivar" }).click();
  await expect(page.getByRole("region", { name: "Arquivadas" })).toBeVisible();
  await fotografar(page, "arquivadas", achados);
  await page.getByRole("button", { name: "Excluir" }).click();
  await expect(page.getByText("Nada pendente")).toBeVisible();
  await fotografar(page, "vazio", achados);

  // Os estados que o serviço só dá quando algo vai mal.
  const falhar = (status: number, code: string) =>
    page.route("**/api/v1/consultas/capturas", (rota) =>
      rota.fulfill({ status, json: { error: { code, message: "Falha sintética." } } }),
    );
  await page.route("**/api/v1/consultas/capturas", () => {}, { times: 1 });
  await page.reload();
  await expect(page.getByText("Carregando capturas")).toBeVisible();
  await fotografar(page, "carregando", achados);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await falhar(503, "indisponivel");
  await page.reload();
  await expect(page.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  await fotografar(page, "erro", achados);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await falhar(403, "sem_permissao");
  await page.reload();
  await expect(page.getByText("Sem permissão")).toBeVisible();
  await fotografar(page, "sem-permissao", achados);

  expect(achados.filter(({ problemas }) => problemas.length)).toEqual([]);
});

test("captura convertida em conta não oferece desfazer a conversão", async ({
  page,
  app,
  casca,
}) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  await page.getByRole("button", { name: "Capturar" }).click();
  const janela = page.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Conta sintética");
  await janela.getByRole("button", { name: "Escolher destino" }).click();
  await janela.getByRole("button", { name: "Conta a pagar" }).click();
  await janela.getByLabel("Valor em R$").fill("0,01");
  await janela.getByLabel("Vencimento").fill("2026-03-18");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toBeHidden();
  const aviso = page.locator(".captura-aviso");
  await expect(aviso).toContainText("Virou conta a pagar.");
  await expect(aviso.getByRole("button", { name: /Desfazer/ })).toHaveCount(0);
  const achados: Achado[] = [];
  await fotografar(page, "conta-convertida", achados, "MC08");
  expect(achados.filter(({ problemas }) => problemas.length)).toEqual([]);
});
