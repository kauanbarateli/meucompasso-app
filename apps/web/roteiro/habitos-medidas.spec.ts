/** As medidas do quadro "Hábitos" e o que muda quando o bloco estreita. Só na porta em memória. */
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import { semear } from "./habitos-dados.ts";

const QUARTA = new Date("2026-03-18T15:00:00Z");

test.skip(({ casca }) => casca !== "memoria", "As medidas usam dados sintéticos em memória.");

async function abrir(page: Page, abrirApp: () => Promise<void>, largura = 1440, altura = 900) {
  await page.setViewportSize({ width: largura, height: altura });
  await page.clock.setFixedTime(QUARTA);
  await abrirApp();
  await semear(page);
  await page.goto("/habitos");
  await page.getByRole("table", { name: "Rotina da semana" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

/** Posições em relação ao canto do bloco, como o quadro as dá. */
const medir = (page: Page) =>
  page.evaluate(() => {
    const um = (seletor: string, dentroDe: string) => {
      const base = document.querySelector(dentroDe)?.getBoundingClientRect();
      const alvo = document.querySelector(seletor)?.getBoundingClientRect();
      if (!base || !alvo) throw new Error(`Sem ${seletor}`);
      return {
        x: alvo.x - base.x,
        meio: alvo.y - base.y + alvo.height / 2,
        y: alvo.y - base.y,
        largura: alvo.width,
        altura: alvo.height,
      };
    };
    const texto = (seletor: string, dentroDe: string) => {
      const no = document.querySelector(seletor);
      const base = document.querySelector(dentroDe)?.getBoundingClientRect();
      if (!no || !base) throw new Error(`Sem ${seletor}`);
      const trecho = document.createRange();
      trecho.selectNodeContents(no);
      const caixa = trecho.getBoundingClientRect();
      return { x: caixa.x - base.x, meio: caixa.y - base.y + caixa.height / 2 };
    };
    const rotina = ".habitos-rotina";
    const mes = ".habitos-mes";
    const meta = ".habitos-meta";
    const dias = [
      ...document.querySelectorAll(".habitos-tabela tbody tr:first-child .habito-caixa"),
    ];
    return {
      rotina: um(rotina, "body"),
      mes: um(mes, "body"),
      meta: um(meta, "body"),
      nome: texto(".habitos-coluna-nome", rotina),
      colunaMeta: texto(".habitos-coluna-meta", rotina),
      passo: (dias[1]?.getBoundingClientRect().x ?? 0) - (dias[0]?.getBoundingClientRect().x ?? 0),
      total: texto(".habitos-mes .habito-link", mes),
      primeiroDia: um(".habito-dia-do-mes", mes),
      barra: um(".habitos-meta-barra", meta),
    };
  });

const perto = (achado: number, quadro: number, nome: string, folga = 2) =>
  expect(Math.abs(achado - quadro), `${nome}: ${achado} e o quadro ${quadro}`).toBeLessThanOrEqual(
    folga,
  );

test("os blocos e o que vai dentro caem onde o quadro diz, em 1440", async ({ page, app }) => {
  await abrir(page, () => app.abrir());
  const m = await medir(page);
  // A meta agora abre a página. Semana e mês ficam lado a lado e a
  // sequência fica com o nome, dando lugar à coluna Meta.
  perto(m.meta.y, 109, "meta em y");
  perto(m.meta.altura, 200, "altura da cena");
  perto(m.rotina.y, m.meta.y + 220, "rotina abaixo da cena");
  perto(m.rotina.altura, 496, "altura da rotina");
  perto(m.nome.meio, 98, "Hábito em y");
  perto(m.colunaMeta.meio, m.nome.meio, "Meta alinhada ao nome");
  perto(m.colunaMeta.x, m.rotina.largura - 122, "Meta em x");
  perto(m.passo, (0.69 * (m.rotina.largura - 40) - 112) / 7, "passo dos dias");
  perto(m.mes.y, m.rotina.y, "mês em y");
  perto(m.mes.x, m.rotina.x + m.rotina.largura + 32, "mês ao lado da semana");
  perto(m.total.x, 0, "total no rodapé do mês");
  perto(m.primeiroDia.altura, 44, "altura do dia do mês");
  perto(m.barra.largura, 336, "largura da barra da meta");
  perto(m.barra.y, 145.5, "barra da meta em y");
});

test("no Painel, quatro hábitos na terceira coluna, com progresso e marcação de hoje", async ({
  page,
  app,
}) => {
  await abrir(page, () => app.abrir());
  await page.goto("/");
  // O quadro semanal completo fica na área de Hábitos. A visão geral usa cartões e o total semanal.
  const bloco = page.locator(".habitos-do-painel");
  await expect(bloco.getByRole("listitem")).toHaveCount(4);
  await expect(bloco.locator(".habitos-andamento")).toBeVisible();
  await expect(bloco.locator(".habito-paisagem")).toHaveCount(4);
  const medida = await bloco.boundingBox();
  if (!medida) throw new Error("Sem bloco");
  const vizinho = await page.locator('[data-bloco="financas"]').boundingBox();
  if (!vizinho) throw new Error("Sem seção de Finanças");
  // A Cápsula reserva 96 px. O panorama tem duas margens de 32 px e dois vãos de 30 px.
  const coluna = (1440 - 96 - 2 * 32 - 2 * 30) / 3;
  perto(medida.x, 1440 - 32 - coluna, "início da terceira coluna");
  perto(medida.width, vizinho.width, "larguras iguais");
  perto(medida.y, vizinho.y, "mesma linha");
  perto(medida.x + medida.width, 1440 - 32, "margem final");
  expect(medida.y + medida.height).toBeLessThanOrEqual(900);
  await expect(bloco.getByRole("button", { name: /hoje$/ })).toHaveCount(4);
});

// Abril de 2026 ocupa cinco linhas; agosto começa num sábado e ocupa seis.
for (const [quando, semanas, altura] of [
  ["2026-04-15", 5, 418],
  ["2026-08-19", 6, 466],
] as const) {
  test(`com ${semanas} semanas, o mês mede ${altura} e a faixa da meta se mantém`, async ({
    page,
    app,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date(`${quando}T15:00:00Z`));
    await app.abrir();
    await semear(page);
    await page.goto("/habitos");
    const mes = page.locator(".habitos-mes");
    await expect(mes.locator("tbody tr")).toHaveCount(semanas);
    perto((await mes.boundingBox())?.height ?? 0, altura, "altura do mês");
    perto((await page.locator(".habitos-meta").boundingBox())?.height ?? 0, 200, "da meta");
  });
}

// O primeiro botão pode ser o sino. Medimos também as duas ações de Hábitos.
for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 375, 1440]) {
    test(`a data não desloca Personagem nem Novo hábito · ${tema} · ${largura}`, async ({
      app,
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: largura, height: 900 });
      await page.clock.setFixedTime(new Date("2026-09-28T15:00:00Z"));
      await app.abrir();
      await page.evaluate(() => sessionStorage.setItem("atraso", "1500"));
      await page.goto("/habitos", { waitUntil: "commit" });
      const topo = page.locator(".habitos-cabecalho");
      const personagem = topo.getByRole("button", { name: "Personagem", exact: true });
      const novo = topo.getByRole("button", { name: "Novo hábito", exact: true });
      const posicoes = () =>
        topo.locator("button").evaluateAll((botoes) =>
          botoes.map((botao) => {
            const { x, y } = botao.getBoundingClientRect();
            return { x, y };
          }),
        );
      await expect(personagem).toBeVisible();
      await expect(novo).toBeVisible();
      const antes = await posicoes();
      await expect(personagem).toBeDisabled();
      await expect(novo).toBeDisabled();
      await expect(topo.locator(".habitos-data")).toContainText("28 de setembro");
      await expect(personagem).toBeEnabled();
      await expect(novo).toBeEnabled();
      await page.evaluate(() => document.fonts.ready);
      expect(await posicoes()).toEqual(antes);
    });
  }
}

test("Novo hábito reserva uma linha para a escolha do ícone, com as ações no rodapé", async ({
  page,
  app,
}) => {
  await abrir(page, () => app.abrir());
  await page.getByRole("button", { name: "Novo hábito" }).press("Enter");
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  const caixa = async (alvo = janela) => {
    const medida = await alvo.boundingBox();
    if (!medida) throw new Error("Sem caixa");
    return medida;
  };
  await janela.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((animacao) => animacao.finished));
  });
  const fora = await caixa();
  const rodape = await caixa(janela.locator(".dialogo-rodape"));
  const salvar = await caixa(janela.getByRole("button", { name: "Salvar" }));
  const cancelar = await caixa(janela.getByRole("button", { name: "Cancelar" }));
  perto(fora.width, 484, "largura");
  // A escolha entre vezes e dias da semana (ADR 0146) soma 85 à altura do quadro, que era 425.
  perto(fora.height, 510, "altura");
  perto(rodape.y - fora.y, 427, "divisor");
  perto(salvar.y - fora.y, 449, "ações");
  perto(salvar.x - fora.x, 322, "Salvar em x");
  perto(salvar.width, 138, "largura do Salvar");
  perto(cancelar.x - fora.x, 24, "Cancelar em x");
  perto(cancelar.width, 111, "largura do Cancelar");
});

for (const largura of [1199, 1000]) {
  test(`em ${largura} os sete dias cabem e a sequência fica inteira`, async ({ page, app }) => {
    await abrir(page, () => app.abrir(), largura);
    const m = await medir(page);
    expect(m.passo).toBeGreaterThanOrEqual(48);
    // Em modo agrupado os dias usam a linha toda, sem coluna de nome.
    expect(m.passo).toBeLessThanOrEqual(m.rotina.largura / 7);
    if (m.rotina.largura > 780) expect(m.passo).toBeLessThan(85);
    const rolagem = await page
      .locator(".habitos-rotina .habito-papel")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(rolagem).toBeLessThanOrEqual(0);
    for (const texto of await page.locator(".habito-sequencia").all()) {
      expect(await texto.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
    await capturarParaAprovacao(
      page,
      {
        ticket: "MC14-01",
        titulo: "Hábitos",
        tela: "habitos",
        estado: "largura-intermediaria",
        tema: "claro",
        largura,
      },
      { fullPage: true },
    );
  });
}

for (const largura of [320, 390, 719, 800]) {
  test(`em ${largura} cada hábito é um grupo com os sete dias à vista`, async ({ page, app }) => {
    await abrir(page, () => app.abrir(), largura);
    const tabela = page.getByRole("table", { name: "Rotina da semana" });
    // A tabela continua tabela para quem lê: cabeçalhos, linhas e células.
    await expect(tabela.getByRole("row")).toHaveCount(5);
    await expect(tabela.getByRole("columnheader")).toHaveCount(9);
    await expect(tabela.getByRole("row", { name: /Caminhar/ }).getByRole("cell")).toHaveCount(8);
    const bloco = await page.locator(".habitos-rotina").boundingBox();
    if (!bloco) throw new Error("Sem bloco");
    const dias = tabela.getByRole("row", { name: /Caminhar/ }).locator(".habito-caixa");
    await expect(dias).toHaveCount(7);
    const caixas = await Promise.all((await dias.all()).map((dia) => dia.boundingBox()));
    for (const caixa of caixas) {
      expect(caixa?.height).toBe(44);
      expect(caixa?.width).toBeGreaterThanOrEqual(40);
      expect(caixa?.y).toBe(caixas[0]?.y);
      expect(caixa?.x ?? 0).toBeGreaterThanOrEqual(bloco.x);
      expect((caixa?.x ?? 0) + (caixa?.width ?? 0)).toBeLessThanOrEqual(bloco.x + bloco.width);
    }
    const larguras = caixas.map((caixa) => Math.round(caixa?.width ?? 0));
    expect(Math.max(...larguras) - Math.min(...larguras)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      largura,
    );
    for (const barra of await page.locator(".habitos-meta-barra").all()) {
      expect((await barra.boundingBox())?.width).toBeGreaterThanOrEqual(40);
    }
  });
}

for (const tema of ["light", "dark"] as const) {
  test(`capturas de foco nas duas grades e em 320 (${tema})`, async ({ page, app }) => {
    test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await abrir(page, () => app.abrir());
    // Pelo teclado, para o anel de foco aparecer.
    await page.getByRole("button", { name: "Caminhar: editar" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await capturarParaAprovacao(
      page,
      {
        ticket: "MC14-01",
        titulo: "Hábitos",
        tela: "habitos",
        estado: "foco-semana",
        tema: tema === "dark" ? "grafite" : "claro",
        largura: 1440,
      },
      { fullPage: true },
    );
    await page.getByRole("gridcell", { name: /hoje$/ }).focus();
    await page.keyboard.press("ArrowLeft");
    await capturarParaAprovacao(
      page,
      {
        ticket: "MC14-01",
        titulo: "Hábitos",
        tela: "habitos",
        estado: "foco-mes",
        tema: tema === "dark" ? "grafite" : "claro",
        largura: 1440,
      },
      { fullPage: true },
    );
    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByRole("button", { name: /^Ler por 20 min, segunda/ }).focus();
    await capturarParaAprovacao(
      page,
      {
        ticket: "MC14-01",
        titulo: "Hábitos",
        tela: "habitos",
        estado: "foco-estreito",
        tema: tema === "dark" ? "grafite" : "claro",
        largura: 320,
      },
      { fullPage: true },
    );
  });
}
