// capturas: MS-32
/** A escolha dos dias, a semana com dias de fora e a folga no Painel, nos dois temas. */
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

/** Uma quarta-feira: há dias passados, o de hoje e dias que não chegaram. */
const QUARTA = new Date("2026-03-18T15:00:00Z");
const temas = ["claro", "grafite"] as const;
const larguras = [1440, 320] as const;
const JANELA = "dialog[open]";
// O trabalho de capturas do GitHub recolhe só esta pasta.
const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;
// Um bit por dia, de segunda (1) a domingo (64).
const SEG_QUA_SEX = 1 + 4 + 16;
const TER_QUI = 2 + 8;

const bloco = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Hábitos", exact: true }) });

async function semear(page: Page) {
  const dias = (...numeros: number[]) => numeros.map((n) => `2026-03-${n}`);
  const habito = (
    nome: string,
    icone: string,
    meta: { vezes: number; escolhidos?: number },
    marcas: string[],
  ) => ({
    id: randomUUID(),
    version: 1,
    nome,
    icone,
    inicio: "2026-03-02",
    metas: [{ desde: "2026-03-02", ...meta }],
    paradas: [],
    marcas,
  });
  const habitos = [
    // Terça é dia de fora: a marca dela conta como extra.
    habito("Caminhar", "steps", { vezes: 3, escolhidos: SEG_QUA_SEX }, dias(16, 17)),
    // Quarta é folga deste.
    habito("Estudar", "graduation", { vezes: 2, escolhidos: TER_QUI }, dias(17)),
    habito("Ler por 20 min", "book", { vezes: 5 }, dias(16, 17)),
  ] as unknown as HabitoEmMemoria[];
  await page.evaluate((lista) => window.memoria.comHabitos(lista), habitos);
  await page.reload();
}

/**
 * O mesmo estado nos dois temas e nas duas larguras, com a auditoria de cada um. Com a janela
 * aberta, o resto da página não recebe foco: a auditoria começa nela.
 */
async function registrar(page: Page, estado: string, inteira = false, raiz = "html") {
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
      await page.evaluate(() => {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
      await capturarParaAprovacao(
        page,
        { ticket: "MS-32", titulo: "Hábitos", tela: "habitos", estado, tema, largura },
        { fullPage: inteira, style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
      // A auditoria mede :focus-visible, que o clique da preparação não liga.
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, raiz), `${estado} ${tema} ${largura}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("capturas dos hábitos por dia da semana", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  test.skip(casca !== "memoria", "O passado dos hábitos é semeado na porta em memória.");
  test.setTimeout(120_000);
  await page.clock.setFixedTime(QUARTA);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await app.abrir();
  await semear(page);

  await expect(bloco(page)).toContainText("Folga hoje");
  await registrar(page, "painel", true);

  await page.getByRole("link", { name: "Ver hábitos" }).click();
  await expect(page.getByText("Dia fora dos escolhidos.")).toBeVisible();
  await registrar(page, "semana", true);

  await page.getByRole("button", { name: "Caminhar: editar" }).click();
  const editar = page.getByRole("dialog", { name: "Editar hábito" });
  await expect(editar.getByRole("checkbox", { name: "Segunda-feira" })).toBeChecked();
  await registrar(page, "editar-dias", false, JANELA);
  await page.keyboard.press("Escape");
  await expect(editar).toHaveCount(0);

  await page.getByRole("button", { name: "Novo hábito" }).click();
  const novo = page.getByRole("dialog", { name: "Novo hábito" });
  await novo.getByLabel("Nome do hábito").fill("Alongar");
  await registrar(page, "novo-vezes", false, JANELA);
  await novo.getByRole("radio", { name: "Dias da semana" }).check();
  await novo.getByRole("button", { name: "Salvar" }).click();
  await expect(novo.getByRole("alert")).toHaveText("Escolha pelo menos um dia.");
  await registrar(page, "novo-sem-dia", false, JANELA);
  for (const dia of ["Segunda-feira", "Quarta-feira", "Sexta-feira"]) {
    await novo.getByRole("checkbox", { name: dia }).check();
  }
  await registrar(page, "novo-dias", false, JANELA);
});
