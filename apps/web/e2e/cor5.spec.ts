import { expect, test } from "@playwright/test";
import { auditarPagina } from "./auditoria";

const abrirIsolada = async (
  page: import("@playwright/test").Page,
  baseURL: string | undefined,
  casca: string,
) => {
  await page.goto(
    new URL(casca === "next" ? "/isolada" : "/isolada.html", baseURL ?? "http://localhost").href,
  );
};

test("COR5 · conclusão controlada aceita marcar, desmarcar e alteração externa", async ({
  page,
  baseURL,
}, info) => {
  await abrirIsolada(page, baseURL, info.project.name);
  const caixa = page.getByRole("checkbox", { name: "Tarefa isolada" });
  await expect(caixa).not.toBeChecked({ timeout: 1000 });
  await caixa.check();
  await expect(caixa).toBeChecked();
  await caixa.uncheck();
  await expect(caixa).not.toBeChecked();
  await page.getByRole("button", { name: "Concluir por fora" }).click();
  await expect(caixa).toBeChecked();
});

test("COR5 · foco inicial, indicado e retorno alternativo da janela", async ({
  page,
  baseURL,
}, info) => {
  await abrirIsolada(page, baseURL, info.project.name);
  const origem = page.getByRole("button", { name: "Abrir diálogo isolado" });
  await origem.click();
  await expect(page.getByRole("textbox", { name: "Primeiro campo" })).toBeFocused({
    timeout: 1000,
  });
  await page.keyboard.press("Escape");
  await expect(origem).toBeFocused();
  await page.getByRole("button", { name: "Abrir diálogo com foco indicado" }).click();
  await expect(page.getByRole("textbox", { name: "Campo indicado" })).toBeFocused({
    timeout: 1000,
  });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Abrir diálogo sem origem" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Retorno alternativo" })).toBeFocused({
    timeout: 1000,
  });
});

test("COR5 · avisos repetidos e simultâneos são anunciados em sequência", async ({
  page,
  baseURL,
}, info) => {
  await abrirIsolada(page, baseURL, info.project.name);
  await page.evaluate(() => {
    const registro: string[] = [];
    Object.assign(window, { anunciosCor5: registro });
    const observer = new MutationObserver(() => {
      const el = document.querySelector('[aria-label="Anúncios de avisos"]');
      const texto = el?.textContent?.trim();
      if (texto) registro.push(texto);
    });
    observer.observe(document.querySelector('[aria-label="Anúncios de avisos"]') as Element, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await page.getByRole("button", { name: "Aviso repetido" }).click({ timeout: 1000 });
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { anunciosCor5: string[] }).anunciosCor5.length),
    )
    .toBe(1);
  await page.getByRole("button", { name: "Aviso repetido" }).click();
  await page.getByRole("button", { name: "Dois avisos juntos" }).click();
  await expect
    .poll(
      () => page.evaluate(() => (window as unknown as { anunciosCor5: string[] }).anunciosCor5),
      { timeout: 6000 },
    )
    .toEqual(["Repetido.", "Repetido.", "Primeiro.", "Segundo."]);
});

test("COR5 · caixa sobre Janela clara e escolha rotulada com erro", async ({
  page,
  baseURL,
}, info) => {
  await abrirIsolada(page, baseURL, info.project.name);
  await page.getByRole("button", { name: "Usar claro" }).click();
  const caixa = page.getByRole("checkbox", { name: "Seleção na Janela" });
  await expect(caixa).toHaveCSS("border-top-color", "rgb(130, 143, 160)", { timeout: 1000 });
  await page.keyboard.press("Tab");
  expect((await auditarPagina(page)).filter((a) => a.elemento === "input#selecao-janela")).toEqual(
    [],
  );
  const escolha = page.getByRole("combobox", { name: "Escolha isolada" });
  await expect(escolha).toHaveAttribute("aria-invalid", "true");
  await expect(escolha).toHaveAttribute("aria-describedby", /escolha-isolada-erro/);
  await expect(page.getByText("Escolha uma opção.")).toBeVisible();
});

test("COR5 · escolha em linha herda texto, tem rótulo acessível e foco visível", async ({
  page,
}) => {
  await page.goto("");
  await page.getByRole("button", { name: "Criar tarefa" }).first().click();
  const dialogo = page.getByRole("dialog", { name: "Nova tarefa" });
  const escolha = dialogo.getByRole("combobox", { name: "Prazo" });
  await expect(escolha).toBeVisible({ timeout: 1000 });
  const medida = await escolha.evaluate((el) => {
    const estilo = getComputedStyle(el);
    const texto = getComputedStyle(el.closest("p") as Element);
    return {
      tamanho: estilo.fontSize,
      linha: estilo.lineHeight,
      peso: estilo.fontWeight,
      familiaIgual: estilo.fontFamily === texto.fontFamily,
      altura: el.getBoundingClientRect().height,
      icone: el.parentElement?.querySelector("svg")?.getBoundingClientRect().width,
    };
  });
  expect(medida).toMatchObject({
    tamanho: "14px",
    linha: "19px",
    peso: "500",
    familiaIgual: true,
    icone: 16,
  });
  expect(medida.altura).toBeGreaterThanOrEqual(24);
  await escolha.selectOption({ label: "Amanhã, 17 de março" });
  await expect(escolha).toHaveValue("amanha");
  await escolha.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(escolha).toBeFocused();
  await expect(escolha).toHaveCSS("outline-width", "3px");
});

test("COR5 · linha com e sem seleção respeita o teclado", async ({ page, baseURL }, info) => {
  await abrirIsolada(page, baseURL, info.project.name);
  const linha = page.locator(".item-lista").filter({ hasText: "Tarefa isolada" });
  const caixa = linha.getByRole("checkbox", { name: "Tarefa isolada" });
  await caixa.focus();
  await page.keyboard.press("Tab");
  const selecionar = linha.getByRole("button", { name: /Tarefa isolada/ });
  await expect(selecionar).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(selecionar).toHaveAttribute("aria-pressed", "true");
  const semSelecao = page.locator(".item-lista").filter({ hasText: "Tarefa sem seleção" });
  await expect(semSelecao.locator(".item-lista-conteudo")).toHaveText(/Tarefa sem seleção/);
  await expect(semSelecao.locator(".item-lista-conteudo")).not.toHaveAttribute("aria-pressed");
  await expect(semSelecao.getByRole("button")).toHaveCount(0);
  await semSelecao.getByRole("checkbox", { name: "Tarefa sem seleção" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Concluir por fora" })).toBeFocused();
});

test("COR5 · quadro 11-74: ícones marcado 19 e avançar 17", async ({ page, baseURL }, info) => {
  await abrirIsolada(page, baseURL, info.project.name);
  for (const [rotulo, tamanho] of [
    ["icone-marcado", 19],
    ["icone-avancar", 17],
  ] as const) {
    const icone = page.getByTestId(rotulo).locator("svg");
    await expect(icone).toHaveAttribute("aria-hidden", "true");
    await expect(icone.locator("path")).not.toHaveCount(0);
    expect(
      await icone.evaluate((el) => [
        el.getBoundingClientRect().width,
        el.getBoundingClientRect().height,
      ]),
    ).toEqual([tamanho, tamanho]);
  }
});
