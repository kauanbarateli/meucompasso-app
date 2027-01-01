// capturas: mc30-01ms67sitec --project=next
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { criarConta, entrar, expect, test } from "./casca.ts";

import { subirComCofre } from "./servico-com-cofre.ts";

const cenas = {
  farol: "Farol",
  dunas: "Dunas",
  aurora: "Aurora",
  trem: "Trem",
  garca: "Garça",
  baloes: "Balões",
  casario: "Casario",
  baleia: "Baleia",
};
const botao = (alvo: Page | Locator, name: string) =>
  alvo.getByRole("button", { name, exact: true });

async function capturar(alvo: Page | Locator, nome: string) {
  if (process.env.CAPTURAS !== "1") return;
  await alvo.screenshot({
    path: fileURLToPath(
      new URL(`../../../test-results/fidelidade/MS-67/${nome}.png`, import.meta.url),
    ),
    animations: "disabled",
    scale: "css",
  });
}

async function conferirJanela(page: Page, janela: Locator, nome: string) {
  await expect(janela).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await janela
    .locator("img")
    .evaluateAll((imagens) =>
      Promise.all(imagens.map((img) => (img as HTMLImageElement).decode())),
    );
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.mouse.move(0, 0);
    const cancelar = botao(janela, "Cancelar");
    const confirma = botao(janela, nome.startsWith("painel-") ? "Aplicar" : "Salvar");
    await expect(cancelar).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(confirma).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(confirma).not.toHaveCSS(
      "background-color",
      await janela.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await capturar(page, `${nome}-${width}`);
    if (width === 320) {
      await cancelar.focus();
      await page.keyboard.press("Tab");
      await expect(confirma).toBeFocused();
      await expect(confirma).toBeInViewport({ ratio: 0.95 });
      await capturar(page, `${nome}-320-acoes`);
      await janela.locator("button[aria-pressed=true]").first().focus();
      await janela.evaluate((el) => {
        for (const area of [el, ...el.querySelectorAll("*")])
          if (area.scrollTop) area.scrollTop = 0;
      });
    }
    expect(await janela.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(
      await janela
        .locator("button")
        .evaluateAll((botoes) =>
          botoes.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent),
        ),
    ).toEqual([]);
  }
}

// Serviço isolado, sem armazenamento. Não interceptar a resposta que oferece ou oculta a foto.
test.use({
  baseURL: async ({ baseURL }, usar, info) => {
    if (info.project.name !== "next") return usar(baseURL);
    const anterior = process.env.ARQUIVOS_SIMULADOS;
    const origem = process.env.APP_ORIGEM;
    process.env.ARQUIVOS_SIMULADOS = "";
    try {
      const servidor = await subirComCofre("start", crypto.randomUUID());
      try {
        process.env.APP_ORIGEM = servidor.origem;
        await usar(servidor.origem);
      } finally {
        await servidor.parar();
      }
    } finally {
      if (anterior === undefined) delete process.env.ARQUIVOS_SIMULADOS;
      else process.env.ARQUIVOS_SIMULADOS = anterior;
      if (origem === undefined) delete process.env.APP_ORIGEM;
      else process.env.APP_ORIGEM = origem;
    }
  },
});
test.beforeEach(async ({ casca, page }, info) => {
  test.skip(
    casca !== "next" || info.project.name !== "next",
    "Cria e relê no servidor sem armazenamento.",
  );
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date());
});

for (const [tema, cor] of [
  ["claro", "light"],
  ["grafite", "dark"],
] as const) {
  test(`oito gravuras do Painel, sem envio e com releitura · ${tema}`, async ({ page, app }) => {
    test.setTimeout(135_000);
    await page.emulateMedia({ colorScheme: cor, reducedMotion: "reduce" });
    await app.abrir();
    const topo = page.locator(".painel-topo");
    const janela = page.getByRole("dialog", { name: "Imagem do topo" });
    const abrir = botao(page, "Imagem do topo");
    const enderecos = new Set<string>();
    for (const [codigo, nome] of Object.entries(cenas)) {
      await abrir.click();
      await expect(botao(janela, "Foto própria")).toHaveCount(0);
      await botao(janela, nome).press("Space");
      await expect(botao(janela, nome)).toHaveAttribute("aria-pressed", "true");
      if (codigo === "farol") await conferirJanela(page, janela, `painel-escolher-${tema}`);
      const src = await botao(janela, nome).locator("img").getAttribute("src");
      await botao(janela, "Aplicar").click();
      await expect(topo).toHaveAttribute("data-imagem", codigo);
      await expect(abrir).toBeFocused();
      const arte = topo.locator(".painel-foto");
      await expect(arte).toHaveAttribute("src", src ?? "ausente");
      await arte.evaluate((el: HTMLImageElement) => el.decode());
      enderecos.add(src ?? "");
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await capturar(topo, `painel-${codigo}-${tema}-${width}`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    expect(enderecos.size).toBe(8);
    await page.reload();
    await expect(topo).toHaveAttribute("data-imagem", "baleia");
    await page.goto("/ajustes/aparencia");
    await expect(page.locator(".conta-previa-capa")).toHaveAttribute(
      "src",
      Array.from(enderecos)[7] ?? "ausente",
    );
    await expect(botao(page, "Escolher imagem do Painel")).toHaveCount(0);
    await capturar(page, `sem-envio-${tema}`);
  });

  test(`cria e edita o projeto com oito cenas sem enviar foto · ${tema}`, async ({ page, app }) => {
    test.setTimeout(135_000);
    await page.emulateMedia({ colorScheme: cor, reducedMotion: "reduce" });
    await app.abrir();
    await page.getByRole("link", { name: "Projetos", exact: true }).click();
    await botao(page, "Novo projeto").click();
    const janela = page.getByRole("dialog", { name: /^(Novo|Editar) projeto$/ });
    await janela.getByLabel("Nome do projeto").fill("Oficina das marés");
    await expect(botao(janela, "Pasta padrão")).toHaveAttribute("aria-pressed", "true");
    const pasta = page.locator(".projetos-pasta--resumo");
    const enderecos = new Set<string>();
    for (const [codigo, nome] of Object.entries(cenas)) {
      if (codigo !== "farol") await botao(page, "Editar projeto").click();
      if (codigo === "dunas")
        await expect(botao(janela, "Farol")).toHaveAttribute("aria-pressed", "true");
      await botao(janela, nome).press("Space");
      await expect(botao(janela, nome)).toHaveAttribute("aria-pressed", "true");
      if (codigo === "farol" || codigo === "dunas")
        await conferirJanela(
          page,
          janela,
          `projeto-${codigo === "farol" ? "novo" : "editar"}-${tema}`,
        );
      const src = await botao(janela, nome).locator("img").getAttribute("src");
      enderecos.add(src ?? "");
      await botao(janela, "Salvar").click();
      await expect(janela).toBeHidden();
      await expect(botao(page, "Escolher capa")).toHaveCount(0);
      const arte = pasta.locator(".projetos-pasta-capa img");
      await expect(arte).toHaveAttribute("src", src ?? "ausente");
      await arte.evaluate((el: HTMLImageElement) => el.decode());
      await capturar(pasta, `projeto-${codigo}-${tema}`);
    }
    expect(enderecos.size).toBe(8);
    await page.reload();
    await expect(pasta.locator(".projetos-pasta-capa")).toHaveAttribute("data-cena", "baleia");
    await botao(page, "Editar projeto").click();
    await botao(janela, "Pasta padrão").click();
    await page.keyboard.press("Escape");
    await botao(janela, "Continuar editando").click();
    await botao(janela, "Salvar").click();
    await expect(pasta.locator(".projetos-pasta-capa svg")).toBeVisible();
  });
}

test("a saudação comprida e as ações cabem sobre a gravura na tela estreita", async ({ page }) => {
  await entrar(page, await criarConta("America/Sao_Paulo", { nome: "Alexandrina Sintética" }));
  const janela = page.getByRole("dialog", { name: "Imagem do topo" });
  await botao(page, "Imagem do topo").click();
  await botao(janela, "Trem").click();
  await botao(janela, "Aplicar").click();
  const topo = page.locator(".painel-topo");
  await expect(topo).toHaveAttribute("data-imagem", "trem");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await capturar(topo, `saudacao-${width}`);
    expect(await topo.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});
