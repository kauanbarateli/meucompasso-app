/** Os estados de antes da estreia, para quem confere o visual. Só na porta em memória. */
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { expect, test } from "./casca.ts";
import { semear } from "./habitos-dados.ts";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

const CAPTURAS = "../../test-results/capturas-mc14-01/estreia";
/** Um domingo, véspera da estreia: é o que sobra quando a conta volta um dia pelo fuso. */
const DOMINGO = new Date("2026-03-22T15:00:00Z");
const LARGURAS = [1440, 768, 320] as const;

test.skip(({ casca }) => casca !== "memoria", "Usa dados sintéticos em memória.");

async function porNovo(page: Page) {
  const novo = {
    id: randomUUID(),
    version: 1,
    nome: "Alongar",
    icone: "target",
    inicio: "2026-03-23",
    metas: [{ desde: "2026-03-23", vezes: 3 }],
    paradas: [],
    marcas: [],
  } as unknown as HabitoEmMemoria;
  await page.evaluate((lista) => window.memoria.comHabitos(lista), [novo]);
  await page.reload();
}

/** O texto da estreia não passa da borda do cartão, em largura nenhuma. */
async function dentroDoCartao(page: Page, onde: string) {
  const sobra = await page.evaluate(() => {
    const cartao = document.querySelector(".habitos-rotina");
    if (!cartao) return 0;
    const borda = cartao.getBoundingClientRect().right;
    const textos = [...cartao.querySelectorAll(".habito-sequencia-conteudo")].map((texto) => {
      const faixa = document.createRange();
      faixa.selectNodeContents(texto);
      return faixa.getBoundingClientRect().right - borda;
    });
    return Math.max(0, ...textos);
  });
  expect.soft(sobra, `${onde}: texto além do cartão`).toBe(0);
}

async function fotografar(page: Page, nome: string, seletor = "main") {
  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    await dentroDoCartao(page, `${nome} em ${largura}`);
    const inteira = seletor === "main";
    await page.screenshot({ path: `${CAPTURAS}/${nome}-${largura}.png`, fullPage: inteira });
    expect.soft(await auditarPagina(page, seletor), `${nome} em ${largura}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

for (const [tema, sufixo] of [
  ["light", "claro"],
  ["dark", "grafite"],
] as const) {
  test(`antes da estreia, no tema ${sufixo}`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(DOMINGO);
    await app.abrir();

    // Só o hábito que ainda não começou: a meta da semana não tem o que somar.
    await porNovo(page);
    await page.goto("/habitos");
    await expect(page.getByText("Sem meta nesta semana.")).toBeVisible();
    await expect(page.getByText("Começa em 23 de março").first()).toBeVisible();
    await fotografar(page, `sem-meta-${sufixo}`);

    // Pelo teclado: depois de um clique, o motor não desenha o anel de foco que a auditoria mede.
    await page.getByRole("button", { name: "Alongar: editar" }).press("Enter");
    await expect(page.getByText("A meta nova vale desde a primeira semana.")).toBeVisible();
    await fotografar(page, `editar-${sufixo}`, "dialog[open]");
    await page.keyboard.press("Escape");

    // Junto dos outros, na tela e no Painel.
    await semear(page);
    await expect(page.getByText("Começa em 23 de março").first()).toBeVisible();
    await fotografar(page, `comeca-em-tela-${sufixo}`);
    await page.goto("/");
    await expect(page.locator(".habitos-do-painel")).toContainText("Começa em 23 de março");
    await fotografar(page, `comeca-em-painel-${sufixo}`);
  });
}
