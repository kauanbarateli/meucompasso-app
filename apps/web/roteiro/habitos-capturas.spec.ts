// capturas: MC14-01
/** A linha da marca sem confirmação, nos dois temas, para a conferência visual. */
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

/** Uma quarta-feira: segunda já passou, e o serviço ainda aceita marcá-la. */
const QUARTA = new Date("2026-03-18T15:00:00Z");
const temas = ["claro", "grafite"] as const;
const larguras = [1440, 320] as const;
const CURTO = "Caminhar";
const LONGO = "Ler vinte páginas antes de dormir";

const rotina = (page: Page) =>
  page.locator("section", {
    has: page.getByRole("heading", { name: "Esta semana", exact: true }),
  });

async function criar(page: Page, nome: string) {
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  await janela.getByLabel("Nome do hábito").fill(nome);
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
}

/** Perde o envio de uma marca e arquiva o hábito pela janela de editar. */
async function arquivarComMarcaPerdida(page: Page, nome: string, dia: RegExp) {
  await page.evaluate(() => {
    window.memoria.segurar = true;
  });
  await rotina(page).getByRole("button", { name: dia }).click();
  await page.evaluate(() => window.memoria.soltar("sem_chegar"));
  await expect(page.getByRole("alert")).toContainText("Não foi possível marcar.");
  await page.getByRole("button", { name: `${nome}: editar` }).click();
  const janela = page.getByRole("dialog", { name: "Editar hábito" });
  await janela.getByRole("button", { name: "Arquivar" }).click();
  await expect(janela).toHaveCount(0);
}

async function fotografar(page: Page, largura: number, arquivo: string) {
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
  const partes = /^(.*)-(claro|grafite)-(\d+)\.png$/.exec(arquivo);
  if (!partes) throw new Error("Nome de captura inválido.");
  await capturarParaAprovacao(
    page,
    {
      ticket: "MC14-01",
      titulo: "Hábitos",
      tela: "habitos",
      estado: partes[1] ?? "estado",
      tema: partes[2] as "claro" | "grafite",
      largura,
    },
    { fullPage: true, style: "nextjs-portal { display: none; }" },
  );
}

test("capturas da linha da marca sem confirmação", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  test.skip(casca !== "memoria", "A perda é programada na porta em memória.");
  test.setTimeout(90_000);
  await page.clock.setFixedTime(QUARTA);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await page.getByRole("button", { name: "Novo hábito" }).click();
  await criar(page, CURTO);
  await page.getByRole("link", { name: "Ver hábitos" }).click();
  await page.getByRole("button", { name: "Novo hábito" }).click();
  await criar(page, LONGO);

  // Um dia anterior ao arquivamento deixa tentar de novo; o próprio dia só deixa descartar.
  await arquivarComMarcaPerdida(page, CURTO, new RegExp(`^${CURTO}, segunda-feira, 16`));
  await arquivarComMarcaPerdida(page, LONGO, new RegExp(`^${LONGO}, .*, hoje$`));

  const lista = page.getByRole("list", { name: "Marcas sem confirmação" });
  await expect(lista.getByRole("listitem")).toHaveCount(2);
  const primeira = lista.getByRole("listitem").filter({ hasText: CURTO });
  const achados: { onde: string; problemas: Awaited<ReturnType<typeof auditarPagina>> }[] = [];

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
      await page.evaluate(
        () => document.activeElement instanceof HTMLElement && document.activeElement.blur(),
      );
      await fotografar(page, largura, `linha-${tema}-${largura}.png`);
      // A auditoria mede :focus-visible. O clique usado na preparação não liga o anel.
      await page.keyboard.press("Tab");
      achados.push({ onde: `linha ${tema} ${largura}`, problemas: await auditarPagina(page) });

      await primeira.getByRole("button", { name: "Descartar a marca" }).press("Enter");
      await fotografar(page, largura, `linha-pergunta-${tema}-${largura}.png`);
      achados.push({ onde: `pergunta ${tema} ${largura}`, problemas: await auditarPagina(page) });
      await primeira.getByRole("button", { name: "Voltar" }).press("Enter");
    }
  }
  expect(achados.filter(({ problemas }) => problemas.length)).toEqual([]);
});
