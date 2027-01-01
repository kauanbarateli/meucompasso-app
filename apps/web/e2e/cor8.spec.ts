import { expect, test } from "@playwright/test";
import { injetarEstilo } from "../roteiro/estilo.ts";
import { auditarPagina } from "./auditoria";

for (const tema of ["claro", "grafite"] as const) {
  test.describe(`COR8 · ${tema}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto("");
      if (tema === "grafite") await page.getByRole("button", { name: "Tema: claro" }).click();
    });

    test("6-184 · prazo nativo acompanha a palavra e mantém foco e espaçamento", async ({
      page,
    }) => {
      await page.getByRole("button", { name: "Criar tarefa" }).first().click();
      const janela = page.getByRole("dialog", { name: "Nova tarefa" });
      const escolha = janela.getByRole("combobox", { name: "Prazo", exact: true });
      await expect(escolha).toBeVisible({ timeout: 1000 });
      const larguras: number[] = [];
      for (const valor of ["Hoje", "Amanhã, 17 de março", "Sem data"]) {
        await escolha.selectOption({ label: valor });
        await expect(escolha.locator("option:checked")).toHaveText(valor);
        await expect(janela.locator(".dialogo-contexto-texto")).toHaveText(
          valor === "Hoje" ? "· Tarefa pessoal" : "· Pessoal",
        );
        const dimensoes = await escolha.evaluate((el) => {
          const janela = el.closest("dialog")?.getBoundingClientRect();
          const estilo = getComputedStyle(el);
          const alvo = el.getBoundingClientRect();
          const seta = el.parentElement?.querySelector("svg")?.getBoundingClientRect();
          const seguinte = el
            .closest("p")
            ?.querySelector(".dialogo-contexto-texto")
            ?.getBoundingClientRect();
          const amostra = document.createElement("span");
          const rotulo = (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? "";
          amostra.textContent = rotulo;
          amostra.style.font = estilo.font;
          amostra.style.letterSpacing = estilo.letterSpacing;
          amostra.style.whiteSpace = "nowrap";
          document.body.append(amostra);
          const larguraTexto = amostra.getBoundingClientRect().width;
          amostra.remove();
          const cor = (token: string) => {
            const item = document.createElement("span");
            item.style.color = `var(${token})`;
            document.body.append(item);
            const valor = getComputedStyle(item).color;
            item.remove();
            return valor;
          };
          return {
            x: alvo.left - (janela?.left ?? 0),
            textoX: alvo.left + Number.parseFloat(estilo.paddingLeft) - (janela?.left ?? 0),
            largura: alvo.width,
            altura: alvo.height,
            larguraTexto,
            seta: seta?.width,
            separador: (seguinte?.left ?? 0) - alvo.right,
            borda: estilo.borderTopWidth,
            fundo: estilo.backgroundColor,
            cor: estilo.color,
            corSeta: getComputedStyle(el.parentElement?.querySelector("svg") as Element).color,
            apoio: cor("--mc-texto-apoio"),
            margens: getComputedStyle(el.closest(".campo--linha") as Element).margin,
          };
        });
        expect(dimensoes.margens).toBe("0px");
        expect(dimensoes.x).toBe(24);
        expect(dimensoes.textoX).toBe(28);
        expect(dimensoes.altura).toBeGreaterThanOrEqual(24);
        expect(dimensoes.seta).toBe(16);
        expect(dimensoes.separador).toBe(13);
        expect(dimensoes.borda).toBe("0px");
        expect(dimensoes.fundo).toBe("rgba(0, 0, 0, 0)");
        expect(dimensoes.cor).toBe(dimensoes.apoio);
        expect(dimensoes.corSeta).toBe(dimensoes.apoio);
        expect(dimensoes.largura - dimensoes.larguraTexto).toBeGreaterThanOrEqual(20);
        expect(dimensoes.largura - dimensoes.larguraTexto).toBeLessThanOrEqual(29);
        larguras.push(dimensoes.largura);
      }
      expect(larguras[1]).toBeGreaterThan(larguras[0] ?? 0);
      expect(larguras[1]).toBeGreaterThan(larguras[2] ?? 0);
      await escolha.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(escolha).toBeFocused();
      await expect(escolha).toHaveCSS("outline-width", "3px");
      await expect(escolha).toHaveCSS("outline-offset", "1px");
    });

    test("6-184 e 11-74 · fechar e cancelar preservam o botão Texto genérico", async ({ page }) => {
      const generico = page.locator(".amostras > .botao--texto").first();
      await page.getByRole("button", { name: "Criar tarefa" }).first().click();
      const janela = page.getByRole("dialog", { name: "Nova tarefa" });
      const medidas = await janela.evaluate((el) => {
        const janela = el.getBoundingClientRect();
        const fechar = el.querySelector(".dialogo-fechar") as HTMLElement;
        const cancelar = el.querySelector(".dialogo-cancelar") as HTMLElement;
        const generico = document.querySelector(".amostras > .botao--texto") as HTMLElement;
        const medida = fechar.getBoundingClientRect();
        const cor = (token: string) => {
          const item = document.createElement("span");
          item.style.color = `var(${token})`;
          el.append(item);
          const valor = getComputedStyle(item).color;
          item.remove();
          return valor;
        };
        return {
          x: medida.left - janela.left,
          largura: medida.width,
          altura: medida.height,
          raio: getComputedStyle(fechar).borderRadius,
          cor: getComputedStyle(fechar).color,
          fundo: getComputedStyle(fechar).backgroundColor,
          icone: fechar.querySelector("svg")?.getBoundingClientRect().width,
          cancelarX: cancelar.getBoundingClientRect().left - janela.left,
          salvarDireita:
            janela.right -
            (el.querySelector(".dialogo-salvar") as HTMLElement).getBoundingClientRect().right,
          cancelar: getComputedStyle(cancelar).color,
          generico: getComputedStyle(generico).color,
          apoio: cor("--mc-texto-apoio"),
          botao: cor("--mc-superficie-botao"),
          principal: cor("--mc-texto-principal"),
          horizonte: cor("--mc-acao-horizonte"),
        };
      });
      expect(medidas).toMatchObject({ x: 426, largura: 32, altura: 32, raio: "9px", icone: 18 });
      expect(medidas.cancelarX).toBe(24);
      // MS-01 iguala o recuo de Salvar ao de Cancelar.
      expect(medidas.salvarDireita).toBe(24);
      expect(medidas.cor).toBe(medidas.apoio);
      expect(medidas.fundo).toBe(medidas.botao);
      expect(medidas.cancelar).toBe(medidas.principal);
      expect(medidas.generico).toBe(medidas.horizonte);
      await expect(generico).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    });

    test("5-392 e 5-395 · contador e ação do cabeçalho", async ({ page }) => {
      const bloco = page.locator(".amostra-bloco-cheio");
      const medidas = await bloco.evaluate((el) => {
        const contador = el.querySelector(".bloco-contador") as HTMLElement;
        const acao = el.querySelector(".bloco-acao button") as HTMLElement;
        const caixa = acao.getBoundingClientRect();
        const cor = (token: string) => {
          const item = document.createElement("span");
          item.style.color = `var(${token})`;
          el.append(item);
          const valor = getComputedStyle(item).color;
          item.remove();
          return valor;
        };
        return {
          contadorY: Math.round(
            contador.getBoundingClientRect().top - el.getBoundingClientRect().top,
          ),
          acaoY: Math.round(caixa.top - el.getBoundingClientRect().top),
          contador: getComputedStyle(contador).color,
          cor: getComputedStyle(acao).color,
          fundo: getComputedStyle(acao).backgroundColor,
          largura: caixa.width,
          altura: caixa.height,
          raio: getComputedStyle(acao).borderRadius,
          icone: acao.querySelector("svg")?.getBoundingClientRect().width,
          apoio: cor("--mc-texto-apoio"),
          principal: cor("--mc-texto-principal"),
          botao: cor("--mc-superficie-botao"),
        };
      });
      expect(medidas).toMatchObject({ largura: 32, altura: 32, raio: "9px", icone: 18 });
      // A linha de 20 px da Plex continua centrada ao lado da ação.
      expect(medidas.contadorY).toBe(22);
      expect(medidas.acaoY).toBe(16);
      expect(medidas.contador).toBe(medidas.apoio);
      expect(medidas.cor).toBe(medidas.principal);
      expect(medidas.fundo).toBe(medidas.botao);
    });

    test("prazo permanece legível sem field-sizing", async ({ page }) => {
      await injetarEstilo(page, ".campo--linha select { field-sizing: fixed !important; }");
      await page.getByRole("button", { name: "Criar tarefa" }).first().click();
      const janela = page.getByRole("dialog", { name: "Nova tarefa" });
      const escolha = janela.getByRole("combobox", { name: "Prazo", exact: true });
      for (const valor of ["Hoje", "Amanhã, 17 de março", "Sem data"]) {
        await escolha.selectOption({ label: valor });
        await expect(escolha.locator("option:checked")).toHaveText(valor);
        await expect(janela.locator(".campo--linha svg")).toBeVisible();
        const medida = await escolha.evaluate((el) => {
          const estilo = getComputedStyle(el);
          const amostra = document.createElement("span");
          amostra.textContent = (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? "";
          amostra.style.font = estilo.font;
          amostra.style.letterSpacing = estilo.letterSpacing;
          amostra.style.whiteSpace = "nowrap";
          document.body.append(amostra);
          const texto = amostra.getBoundingClientRect().width;
          amostra.remove();
          const caixa = el.getBoundingClientRect();
          const seta = el.parentElement?.querySelector("svg")?.getBoundingClientRect();
          return {
            altura: caixa.height,
            disponivel:
              caixa.width - parseFloat(estilo.paddingLeft) - parseFloat(estilo.paddingRight),
            texto,
            seta: seta?.width,
            setaDentro: !!seta && seta.left >= caixa.left && seta.right <= caixa.right,
          };
        });
        expect(medida.altura).toBeGreaterThanOrEqual(24);
        expect(medida.disponivel).toBeGreaterThanOrEqual(medida.texto);
        expect(medida.seta).toBe(16);
        expect(medida.setaDentro).toBe(true);
      }
    });

    test("a auditoria exige seta para escolha em linha sem borda", async ({ page }) => {
      await page.getByRole("button", { name: "Criar tarefa" }).first().click();
      await page.locator(".dialogo[open] .campo--linha svg").evaluate((el) => el.remove());
      const achados = await auditarPagina(page, ".dialogo[open]");
      expect(achados.some((a) => a.tipo === "contorno" && a.detalhe.includes("seta"))).toBe(true);
    });
  });
}
