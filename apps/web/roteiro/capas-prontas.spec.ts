// capturas: mc30-01ms67site --project=next
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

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
    await capturar(page, `${nome}-${width}`);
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

test.beforeEach(async ({ casca, page }) => {
  test.skip(casca !== "next", "Cria e relê no banco isolado do site.");
  // A sessão do serviço precisa acompanhar o relógio do navegador nas capturas.
  if (process.env.CAPTURAS === "1") await page.clock.install({ time: new Date() });
  // Só o sinal é desligado. Criação, troca e leitura usam o serviço local.
  await page.route("**/api/v1/consultas/capaDoPainel", async (rota) => {
    const response = await rota.fetch();
    const json = await response.json();
    if (json.data) json.data.photo_available = false;
    await rota.fulfill({ response, json });
  });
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
