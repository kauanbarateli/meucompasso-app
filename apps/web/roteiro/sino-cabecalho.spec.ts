import { expect, test } from "./casca.ts";

for (const largura of [320, 1440]) {
  for (const tema of ["claro", "grafite"] as const) {
    test(`o sino e as ações cabem nos cabeçalhos em ${largura}, ${tema}`, async ({ page, app }) => {
      test.slow();
      await page.setViewportSize({ width: largura, height: 900 });
      await app.abrir();
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      for (const nome of [
        "Painel",
        "Tarefas",
        "Agenda",
        "Projetos",
        "Hábitos",
        "Estudos",
        "Notas",
        "Finanças",
        "Biblioteca",
        "Drive",
      ]) {
        await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
        await page.locator("aside.menu").getByRole("link", { name: nome, exact: true }).click();
        const sino = page.locator(".avisos-sino");
        await expect(sino, nome).toHaveCount(1);
        await expect(sino, nome).toBeVisible();
        await expect(sino, nome).toHaveAccessibleName(/^Avisos(?:,|$)/);
        const caixa = await sino.boundingBox();
        if (!caixa) throw new Error(`${nome}: sino sem caixa visível.`);
        expect(caixa.width).toBe(40);
        expect(caixa.height).toBe(40);
        expect(caixa.x).toBeGreaterThanOrEqual(0);
        expect(caixa.x + caixa.width).toBeLessThanOrEqual(largura);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          nome,
        ).toBeLessThanOrEqual(largura);
        if (largura === 320) {
          const sobrepostas = await sino.evaluate((botao) => {
            let cabecalho: Element | null = botao.parentElement;
            while (cabecalho && !cabecalho.querySelector("h1")) cabecalho = cabecalho.parentElement;
            const titulo = cabecalho?.querySelector("h1");
            if (!cabecalho || !titulo) throw new Error("Cabeçalho sem título.");
            const texto = document.createRange();
            texto.selectNodeContents(titulo);
            const t = texto.getBoundingClientRect();
            return [...cabecalho.querySelectorAll("button, a")]
              .filter((acao) => {
                const a = acao.getBoundingClientRect();
                return (
                  a.width > 0 &&
                  a.height > 0 &&
                  a.left < t.right &&
                  a.right > t.left &&
                  a.top < t.bottom &&
                  a.bottom > t.top
                );
              })
              .map((acao) => acao.getAttribute("aria-label") ?? acao.textContent?.trim());
          });
          expect(sobrepostas, `${nome}: ações sobre o título`).toEqual([]);
        }
        if (nome === "Biblioteca") {
          const adicionar = page
            .getByRole("button", { name: "Adicionar livro", exact: true })
            .first();
          await expect(adicionar).toBeEnabled();
          if (largura === 320) {
            const separacao = await page.locator(".biblioteca-titulo").evaluate((cabecalho) => {
              const titulo = cabecalho.querySelector(":scope > div:first-child");
              const acoes = cabecalho.querySelectorAll(
                ":scope > .acao-do-cabecalho, :scope > button",
              );
              if (!titulo || acoes.length !== 3)
                throw new Error("Biblioteca: cabeçalho incompleto.");
              return [...acoes].map(
                (acao) => acao.getBoundingClientRect().top - titulo.getBoundingClientRect().bottom,
              );
            });
            for (const distancia of separacao) expect(distancia).toBeGreaterThanOrEqual(0);
          }
          if (largura === 1440) {
            const posicoes = await page.locator(".biblioteca-titulo").evaluate((cabecalho) => {
              const sino = cabecalho.querySelector(".avisos-sino");
              const acao = cabecalho.querySelector(":scope > button");
              if (!sino || !acao) throw new Error("Biblioteca: cabeçalho incompleto.");
              const caixaDoSino = sino.getBoundingClientRect();
              const caixaDaAcao = acao.getBoundingClientRect();
              return {
                distancia: caixaDaAcao.left - caixaDoSino.right,
                ySino: caixaDoSino.y,
                yAcao: caixaDaAcao.y,
              };
            });
            expect(Math.abs(posicoes.yAcao - posicoes.ySino)).toBeLessThanOrEqual(1);
            expect(posicoes.distancia).toBeGreaterThanOrEqual(0);
            expect(posicoes.distancia).toBeLessThanOrEqual(12);
          }
        }
        await sino.focus();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("dialog", { name: "Central de avisos" })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(sino).toBeFocused();
      }
    });
  }
}
