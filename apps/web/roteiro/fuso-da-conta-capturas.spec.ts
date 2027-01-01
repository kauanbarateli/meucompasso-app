// capturas: MC14-02
/** Os estados sem quadro de MC14-02, nos dois temas, para a aprovação do responsável. */
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const temas = ["claro", "grafite"] as const;
const larguras = [1440, 320] as const;

async function fotografar(page: Page, largura: number, arquivo: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
  const partes = /^(.*)-(claro|grafite)-(\d+)\.png$/.exec(arquivo);
  if (!partes) throw new Error("Nome de captura inválido.");
  await capturarParaAprovacao(
    page,
    {
      ticket: "MC14-02",
      titulo: "Fuso da conta",
      tela: "fuso",
      estado: partes[1] ?? "estado",
      tema: partes[2] as "claro" | "grafite",
      largura,
    },
    { style: "nextjs-portal { display: none; }" },
  );
}

test.use({ timezoneId: "Europe/Lisbon" });

test("capturas do fuso da conta", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  test.skip(casca !== "memoria", "A conta sintética vive na porta em memória.");
  test.setTimeout(90_000);
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  for (const tema of temas) {
    for (const largura of larguras) {
      const nome = `${tema}-${largura}`;
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({
        reducedMotion: "reduce",
        colorScheme: tema === "grafite" ? "dark" : "light",
      });
      await app.abrir();
      await page.evaluate(
        (modo) => document.documentElement.setAttribute("data-mc-theme", modo),
        tema,
      );
      const sugestao = page.getByRole("complementary", { name: "Sugestão de fuso" });
      await expect(sugestao).toBeVisible();
      await fotografar(page, largura, `painel-sugestao-${nome}.png`);
      expect.soft(await auditarPagina(page), `painel ${nome}`).toEqual([]);
      if (largura <= 1000)
        await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
      await page.getByRole("link", { name: /Minha conta/ }).click();
      const linha = page.getByRole("button", { name: /^Fuso horário:/ });
      await expect(linha).toBeVisible();
      await fotografar(page, largura, `ajustes-linha-${nome}.png`);
      await linha.click();
      const janela = page.getByRole("dialog", { name: "Trocar o fuso horário" });
      await expect(janela.getByLabel("Cidade")).toBeVisible();
      await fotografar(page, largura, `janela-busca-${nome}.png`);
      await janela.getByLabel("Cidade").fill("toquio");
      await janela.getByRole("radio", { name: /^Tóquio/ }).check();
      await fotografar(page, largura, `janela-previa-${nome}.png`);
      expect.soft(await auditarPagina(page), `janela ${nome}`).toEqual([]);
      await janela.getByRole("button", { name: "Cancelar" }).click();
      await expect(janela).toHaveCount(0);
    }
  }
});
