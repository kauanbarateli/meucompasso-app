// capturas: mc30-01g --project=memoria --project=safari
/** Fotos da revisão: o mesmo cenário em duas árvores, sem o menu, para comparar ponto a ponto. */
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { semear } from "./habitos-dados.ts";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

const PASTA = fileURLToPath(new URL("../../../test-results/fidelidade/VISUAL/", import.meta.url));
const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));
const LARGURAS = [1440, 390, 375, 320];
test.skip(({ casca }) => casca !== "memoria", "Dados de prova.");

async function fotos(page: Page, nome: string, inteira = true) {
  const projeto = test.info().project.name;
  for (const width of LARGURAS) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    });
    await page.screenshot({
      path: `${PASTA}${projeto}/${nome}-${width}.png`,
      animations: "disabled",
      caret: "hide",
      fullPage: inteira,
      style: "aside.menu{visibility:hidden!important}",
    });
  }
}
async function pronto(page: Page, dispensar = true) {
  await expect(page.locator(".painel.panorama")).toBeVisible();
  await expect(page.locator(".painel-topo p")).toBeVisible();
  const aviso = page.getByRole("button", { name: "Dispensar aviso" });
  if (dispensar && (await aviso.isVisible())) await aviso.click();
}
async function editor(page: Page) {
  await page.getByRole("button", { name: "Imagem do topo", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Imagem do topo" });
  await expect(janela).toBeVisible();
  return janela;
}

for (const tema of ["light", "dark"] as const) {
  test(`painel ${tema}`, async ({ page, app }) => {
    test.setTimeout(240_000);
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    await pronto(page, false);
    await expect(page.getByText("Nenhum hábito ainda.").first()).toBeVisible();
    await fotos(page, `${tema}-vazio-como-abre`);
    await app.tarefaDeOntem("Revisar o orçamento da oficina");
    await app.tarefaDeOntem("Separar material para o curso");
    await app.tarefaDeOntem("Conferir a entrega de sementes");
    await semear(page);
    await page.goto("/?panorama=completo");
    await pronto(page);
    await expect(page.locator(".habitos-andamento")).toBeVisible();
    await expect(page.getByText("O jardim dos ventos").first()).toBeVisible();
    await fotos(page, `${tema}-completo`);
    await page.locator('[data-bloco="leitura-atual"]').scrollIntoViewIfNeeded();
    await page.evaluate(() => document.documentElement.setAttribute("data-mc-sem-transparencia", ""));
    await fotos(page, `${tema}-solido`);
    await page.evaluate(() => document.documentElement.removeAttribute("data-mc-sem-transparencia"));
    let janela = await editor(page);
    await fotos(page, `${tema}-editor`, false);
    const escolha = page.waitForEvent("filechooser");
    await janela.getByText("Foto própria").click();
    await (await escolha).setFiles(imagem);
    await janela.getByRole("slider").press("ArrowRight");
    await expect(janela.getByRole("slider")).toHaveValue("1.05");
    await fotos(page, `${tema}-recorte`, false);
    await janela.getByText("Aplicar", { exact: true }).click();
    const topo = page.locator(".painel-topo");
    await expect(topo).toHaveAttribute("data-imagem", "foto_propria");
    await expect(topo.locator("img")).toHaveAttribute("src", /^blob:/);
    await expect(janela).toHaveCount(0);
    await topo.locator("img").evaluate((img: HTMLImageElement) => img.decode());
    await fotos(page, `${tema}-foto`, false);
    for (const [nome, valor] of [
      ["Gravura 2", "gravura_2"],
      ["Sem imagem", "sem_imagem"],
    ] as const) {
      janela = await editor(page);
      await janela.getByRole("button", { name: nome, exact: true }).click();
      await janela.getByRole("button", { name: "Aplicar" }).click();
      await expect(topo).toHaveAttribute("data-imagem", valor);
      await expect(janela).toHaveCount(0);
      await fotos(page, `${tema}-${valor}`, false);
    }
  });

  test(`habitos ${tema}`, async ({ page, app }) => {
    test.setTimeout(240_000);
    await page.clock.setFixedTime(new Date("2026-04-16T15:00:00Z"));
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await app.abrir();
    const dia = (n: number) => new Date(Date.UTC(2026, 3, n)).toISOString().slice(0, 10);
    const marcas = [
      [-8, -7, -6, -1, 0, 1, 6, 7, 8, 13, 14, 16],
      [6, 7, 8, 13, 15],
      [13],
      [15],
    ];
    const lista = ["Ler por 20 min", "Caminhar", "Estudar design", "Cuidar das plantas"].map(
      (nome, i) => ({
        id: `01990000-0000-7000-8000-00000000000${i + 2}`,
        version: 1,
        nome,
        icone: ["book", "steps", "graduation", "sprout"][i],
        inicio: dia(-8),
        metas: [{ desde: dia(-8), vezes: [3, 3, 3, 2][i] }],
        paradas: [],
        marcas: (marcas[i] ?? []).map(dia),
        estudo: i === 2 ? [dia(14)] : [],
      }),
    ) as unknown as HabitoEmMemoria[];
    await page.evaluate((l) => window.memoria.comHabitos(l), lista);
    await page.goto("/habitos");
    await expect(page.getByRole("img", { name: "Personagem sorrindo" })).toBeVisible();
    await fotos(page, `${tema}-habitos`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Personagem", exact: true }).click();
    const visual = page.getByRole("dialog", { name: "Seu personagem" });
    await expect(visual).toBeVisible();
    await fotos(page, `${tema}-personagem`, false);
    const cor = visual
      .getByRole("group", { name: "Camiseta", exact: true })
      .getByRole("radio", { name: "Preto", exact: true });
    await cor.press("ArrowRight");
    await expect(
      visual.getByRole("group", { name: "Camiseta", exact: true }).getByRole("radio", { name: "Anil", exact: true }),
    ).toBeFocused();
    await fotos(page, `${tema}-personagem-foco`, false);
    await visual.getByRole("button", { name: "Cancelar" }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: /Meus postais/ }).click();
    await expect(page.getByRole("dialog", { name: "Meus postais" })).toBeVisible();
    await fotos(page, `${tema}-postais`, false);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Sem movimento, o aceno não anima; com movimento, dura 580 ms na curva do sistema.
    await page.getByRole("button", { name: /^Caminhar, .*hoje$/ }).press("Space");
    const aceno = page.locator(".habito-aceno");
    await expect(page.getByRole("img", { name: "Personagem acenando" })).toBeVisible();
    await expect(aceno).toHaveCSS("animation-name", "none");
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "no-preference" });
    await expect(aceno).toHaveCSS("animation-name", "habito-acenar");
    await expect(aceno).toHaveCSS("animation-duration", /^(0\.58s|580ms)$/);
    await expect(aceno).toHaveCSS("animation-timing-function", "cubic-bezier(0.23, 1, 0.32, 1)");
    await expect(aceno).toHaveCSS("animation-iteration-count", "1");
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await fotos(page, `${tema}-aceno`);
  });
}
