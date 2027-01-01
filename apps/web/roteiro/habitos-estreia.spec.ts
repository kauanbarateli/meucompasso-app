/** Os estados de antes da estreia, para quem confere o visual. Só na porta em memória. */
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import { semear } from "./habitos-dados.ts";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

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

/** Um hábito pausado na semana: no Painel, "Pausado" também precisa aparecer inteiro. */
async function porPausado(page: Page) {
  const pausado = {
    id: randomUUID(),
    version: 1,
    nome: "Escrever antes de dormir",
    icone: "target",
    inicio: "2026-03-16",
    metas: [{ desde: "2026-03-16", vezes: 3 }],
    paradas: [{ motivo: "pausa", de: "2026-03-18", ate: null }],
    marcas: [],
  } as unknown as HabitoEmMemoria;
  await page.evaluate((lista) => window.memoria.comHabitos(lista), [pausado]);
  await page.reload();
}

/** O anel de foco de Salvar cabe na janela: 3 px de traço e 1 de afastamento. */
async function salvarComFoco(page: Page, onde: string) {
  await page.getByRole("button", { name: "Salvar" }).focus();
  const sobra = await page.evaluate(() => {
    const botao = document.activeElement as HTMLElement;
    const janela = botao.closest("dialog") as HTMLElement;
    return botao.getBoundingClientRect().right + 4 - janela.getBoundingClientRect().right;
  });
  expect.soft(sobra, `${onde}: anel de Salvar além da janela`).toBeLessThanOrEqual(0);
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

/** No bloco do Painel, nome e situação aparecem inteiros: nada cortado por reticências. */
async function nomesInteiros(page: Page, onde: string) {
  // A letra do Linux e do Windows é um pouco mais larga. Abaixo de 1280, o nome tem de aguentar.
  const estreita = (page.viewportSize()?.width ?? 0) < 1280;
  const folga = estreita
    ? await page.addStyleTag({
        content:
          ".habitos-lista-habito, .habito-no-painel-texto strong { letter-spacing: 0.06em; }",
      })
    : null;
  const cortados = await page.evaluate(() =>
    [...document.querySelectorAll(".habitos-lista-habito, .habito-no-painel-texto strong")]
      .filter((celula) => celula.scrollWidth > celula.clientWidth)
      .map((celula) => celula.textContent),
  );
  await folga?.evaluate((estilo) => estilo.parentNode?.removeChild(estilo));
  expect.soft(cortados, `${onde}: nomes cortados`).toEqual([]);
}

async function fotografar(page: Page, nome: string, seletor = "main") {
  const janela = seletor !== "main";
  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    if (janela) await salvarComFoco(page, `${nome} em ${largura}`);
    await dentroDoCartao(page, `${nome} em ${largura}`);
    await nomesInteiros(page, `${nome} em ${largura}`);
    const inteira = !janela;
    const tema = nome.endsWith("-grafite") ? "grafite" : "claro";
    await capturarParaAprovacao(
      page,
      {
        ticket: "MC14-01",
        titulo: "Estreia de hábitos",
        tela: "estreia",
        estado: nome.replace(/-(claro|grafite)$/, ""),
        tema,
        largura,
      },
      { fullPage: inteira },
    );
    if (largura === 768 && nome.startsWith("comeca-em-painel")) {
      // Como no Linux e no Windows: o nome que não cabe passa para a segunda linha.
      const larga = await page.addStyleTag({
        content:
          ".habitos-lista-habito, .habito-no-painel-texto strong { letter-spacing: 0.06em; }",
      });
      await capturarParaAprovacao(page.locator(".habitos-do-painel"), {
        ticket: "MC14-01",
        titulo: "Estreia de hábitos",
        tela: "estreia",
        estado: `${nome}-letra-larga`,
        tema,
        largura,
      });
      await larga.evaluate((estilo) => estilo.parentNode?.removeChild(estilo));
    }
    expect.soft(await auditarPagina(page, seletor), `${nome} em ${largura}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

for (const [tema, sufixo] of [
  ["light", "claro"],
  ["dark", "grafite"],
] as const) {
  test(`antes da estreia, no tema ${sufixo}`, async ({ page, app }) => {
    test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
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
    await porPausado(page);
    await page.goto("/");
    await expect(page.locator(".habitos-do-painel")).toContainText("Pausado");
    await expect(page.locator(".habitos-do-painel")).toContainText("Começa em 23 de março");
    await fotografar(page, `comeca-em-painel-${sufixo}`);
  });
}
