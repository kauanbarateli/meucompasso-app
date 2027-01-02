// capturas: MS-18-V2 --project=next
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

const directory = fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url));

async function checkScreen(page: Page, estado: string) {
  const surfaces = page.locator(".cofre-cartao, .cofre-lista, .cofre-detalhe");
  await expect(surfaces.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate((cor) => document.documentElement.setAttribute("data-mc-theme", cor), tema);
    for (const largura of [1440, 390]) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      const context = `${estado} · ${tema} · ${largura}`;
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth), context)
        .toBeLessThanOrEqual(largura);
      const transparent = await surfaces.evaluateAll((elements) =>
        elements
          .filter((element) => {
            const style = getComputedStyle(element);
            return (
              style.backgroundColor.startsWith("rgba(") ||
              style.backgroundImage !== "none" ||
              style.backdropFilter !== "none"
            );
          })
          .map((element) => element.className),
      );
      expect.soft(transparent, context).toEqual([]);
      // A foto da página inteira pode pôr a barra fixa no meio dos dados.
      // No celular, vá até o detalhe como a pessoa faria e teste os pontos de toque.
      await page.evaluate(
        (detail) => {
          window.scrollTo(0, detail ? document.documentElement.scrollHeight : 0);
        },
        largura === 390 && estado === "item",
      );
      if (largura === 390) {
        const controls = page.locator(
          estado === "item" ? ".cofre-detalhe button" : ".cofre-cartao button, .cofre-lista button",
        );
        const covered = await controls.evaluateAll((buttons) =>
          buttons
            .filter((button) => {
              const box = button.getBoundingClientRect();
              const top = document.elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2,
              );
              return box.height && !button.contains(top);
            })
            .map((button) => button.textContent?.trim()),
        );
        expect.soft(covered, context).toEqual([]);
      }
      // A chave é da conta descartável, mas nem ela deve aparecer nos PNGs públicos.
      const options = {
        diretorio: directory,
        fullPage: false,
        mask: [page.locator("output.cofre-chave")],
        maskColor: await page
          .locator(".cofre-tela")
          .evaluate((element) => getComputedStyle(element).color),
      };
      await capturarParaAprovacao(
        page,
        { ticket: "MS-18", titulo: "Cofre", tela: "cofre", estado, tema, largura },
        options,
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("o Cofre mantém superfícies sólidas da criação ao bloqueio, à troca e à perda de acesso", async ({
  browser,
  casca,
}) => {
  test.skip(casca !== "next", "Só a conta sintética liberada neste servidor tem Cofre.");
  test.setTimeout(210_000);
  const account = await criarConta();
  const service = await subirComCofre("start", account.titular);
  const context = await browser.newContext({
    baseURL: service.origem,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });
  try {
    const page = await context.newPage();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const password = page.getByLabel("Senha do Cofre", { exact: true });
    const phrase = `Frase sintética de prova ☆ ${randomBytes(8).toString("hex")}`;
    await entrar(page, account);
    await page.goto("/cofre");
    await button("Configurar Cofre").first().click();
    await expect(password).toHaveAttribute("type", "password");
    await checkScreen(page, "criar");
    await password.fill(phrase);
    await page.getByRole("checkbox", { name: /ninguém recupera/ }).check();
    await button("Gerar chave").click();
    const key = page.getByLabel("Chave de recuperação", { exact: true });
    await expect(key).toBeVisible({ timeout: 30_000 });
    await expect(button("Continuar")).toBeDisabled();
    await expect(page.locator("output.cofre-chave")).toBeVisible();
    await checkScreen(page, "chave-ocultada");
    const groups = ((await key.textContent()) ?? "").split("-");
    await page.getByRole("checkbox", { name: /Anotei a chave/ }).check();
    await button("Continuar").click();
    const requested = page.getByRole("textbox", { name: /^Grupo \d+$/ });
    await expect(requested).toHaveCount(2);
    for (const field of await requested.all()) {
      const number = await field.evaluate((input) =>
        Number((input as HTMLInputElement).labels?.[0]?.textContent?.split(" ").at(-1)),
      );
      await field.fill(groups[number - 1] ?? "");
    }
    await button("Confirmar chave").click();
    await expect(page.getByText("Chave confirmada")).toBeVisible({ timeout: 30_000 });
    await button("Desbloquear").first().click();
    await expect(password).toBeVisible();
    await checkScreen(page, "acesso");
    await button("Usar chave de recuperação").click();
    await expect(page.getByLabel("Chave de recuperação", { exact: true })).toHaveAttribute(
      "type",
      "password",
    );
    await checkScreen(page, "recuperar");
    await button("Cancelar").click();
    await button("Perdi a senha e a chave").click();
    await expect(button("Apagar o Cofre")).toBeDisabled();
    await checkScreen(page, "perda");
    await button("Voltar").click();
    await password.fill(phrase);
    await button("Desbloquear").click();
    await expect(page.getByRole("heading", { name: "Itens privados" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Carregando itens…")).toHaveCount(0);
    await checkScreen(page, "aberto");
    await button("Novo item").click();
    await page.getByLabel("Título").fill("Clube de leitura");
    await page.getByLabel("Usuário", { exact: true }).fill("leitura@exemplo.invalid");
    await page.getByLabel("Senha", { exact: true }).fill("Exemplo de teste");
    await button("Guardar").click();
    await expect(button("Clube de leitura, Login")).toBeVisible();
    await expect(page.getByText("Exemplo de teste")).toHaveCount(0);
    await expect(button("Mostrar senha")).toBeVisible();
    await button("Mostrar senha").focus();
    await page.keyboard.press("Tab");
    await expect(button("Copiar senha")).toBeFocused();
    await checkScreen(page, "item");
    await button("Trocar senha e chave").click();
    await expect(page.getByLabel("Senha atual do Cofre")).toHaveAttribute("type", "password");
    await checkScreen(page, "troca");
    await button("Cancelar").click();
    await button("Bloquear").click();
    await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(page.getByText("Clube de leitura")).toHaveCount(0);
    await checkScreen(page, "bloqueado");
  } finally {
    await context.close();
    await service.parar();
  }
});
