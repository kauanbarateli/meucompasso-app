import { expect, test } from "@playwright/test";

for (const tema of ["claro", "grafite"] as const) {
  test.describe(`COR6 · ${tema}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto("");
      if (tema === "grafite") await page.getByRole("button", { name: "Tema: claro" }).click();
    });

    test("3-216, 3-217 e 3-221 · vínculo e hora têm colunas fixas, mesmo com título longo", async ({
      page,
    }) => {
      const linha = page.locator(".amostra-bloco-cheio .item-lista--compacta").nth(2);
      await expect(linha.locator(".item-lista-origem")).toHaveText("Aurora");
      const medidas = await linha.evaluate((el) => {
        const bloco = el.closest(".bloco")?.getBoundingClientRect();
        const icone = el.querySelector(".item-lista-vinculo svg")?.getBoundingClientRect();
        const vinculo = el.querySelector(".vinculo-externo") as HTMLElement;
        const texto = [...vinculo.childNodes].find(
          (no) => no.nodeType === Node.TEXT_NODE && no.textContent?.trim(),
        );
        const intervalo = document.createRange();
        if (texto) intervalo.selectNodeContents(texto);
        const label = intervalo.getBoundingClientRect();
        const hora = el.querySelector(".item-lista-detalhe")?.getBoundingClientRect();
        return {
          iconeX: (icone?.left ?? 0) - (bloco?.left ?? 0),
          larguraIcone: icone?.width,
          alturaIcone: icone?.height,
          textoX: label.left - (bloco?.left ?? 0),
          vao: label.left - (icone?.right ?? 0),
          peso: getComputedStyle(vinculo).fontWeight,
          horaAteFim: el.getBoundingClientRect().right - (hora?.right ?? 0),
          horaAteBloco: (bloco?.right ?? 0) - (hora?.right ?? 0),
          espacoParaHora: (hora?.left ?? 0) - label.right,
        };
      });
      expect(medidas).toMatchObject({
        iconeX: 476,
        larguraIcone: 16,
        alturaIcone: 16,
        textoX: 498,
        vao: 6,
        peso: "600",
        horaAteFim: 10,
        horaAteBloco: 25,
      });
      expect(medidas.espacoParaHora).toBeGreaterThanOrEqual(20);
      await linha.locator(".item-lista-titulo").evaluate((el) => {
        el.textContent =
          "Uma tarefa com título bastante longo para conferir o corte antes da coluna de vínculo sem mover os demais dados";
      });
      const longa = await linha.evaluate((el) => {
        const titulo = el.querySelector(".item-lista-titulo") as HTMLElement;
        const vinculo = el.querySelector(".item-lista-vinculo")?.getBoundingClientRect();
        const hora = el.querySelector(".item-lista-detalhe")?.getBoundingClientRect();
        const bloco = el.closest(".bloco")?.getBoundingClientRect();
        return {
          cortado: titulo.scrollWidth > titulo.clientWidth,
          tituloAteVinculo: (vinculo?.left ?? 0) - titulo.getBoundingClientRect().right,
          vinculoX: (vinculo?.left ?? 0) - (bloco?.left ?? 0),
          horaAteBloco: (bloco?.right ?? 0) - (hora?.right ?? 0),
        };
      });
      expect(longa.cortado).toBe(true);
      expect(longa.tituloAteVinculo).toBeGreaterThanOrEqual(0);
      expect(longa.vinculoX).toBe(476);
      expect(longa.horaAteBloco).toBe(25);
    });

    test("3-214 e 3-222 · sem vínculo, reserva as colunas e mantém a hora", async ({ page }) => {
      const linha = page.locator(".amostra-bloco-cheio .item-lista--compacta").first();
      await expect(linha.locator(".item-lista-vinculo")).toHaveCount(0);
      await linha.locator(".item-lista-titulo").evaluate((el) => {
        el.textContent =
          "Uma tarefa sem vínculo com título muito comprido que precisa ser cortado antes do espaço reservado às colunas";
      });
      const medidas = await linha.evaluate((el) => {
        const bloco = el.closest(".bloco")?.getBoundingClientRect();
        const titulo = el.querySelector(".item-lista-titulo") as HTMLElement;
        const hora = el.querySelector(".item-lista-detalhe")?.getBoundingClientRect();
        return {
          cortado: titulo.scrollWidth > titulo.clientWidth,
          tituloFim: titulo.getBoundingClientRect().right - (bloco?.left ?? 0),
          horaAteFim: el.getBoundingClientRect().right - (hora?.right ?? 0),
          horaAteBloco: (bloco?.right ?? 0) - (hora?.right ?? 0),
        };
      });
      expect(medidas.cortado).toBe(true);
      expect(medidas.tituloFim).toBeLessThanOrEqual(476);
      expect(medidas.horaAteFim).toBe(10);
      expect(medidas.horaAteBloco).toBe(25);
    });
  });
}
