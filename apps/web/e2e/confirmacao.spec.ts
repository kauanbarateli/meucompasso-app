/**
 * A janela de confirmação (FN-06): medidas do quadro 6-53, foco, estados e capturas nos dois
 * temas, em 1440 e 390.
 */
import { expect, type Page, test } from "@playwright/test";
import { auditarPagina } from "./auditoria";

const CAPTURAS = "../../test-results/capturas-fn-06";

async function abrir(page: Page, quadro: string, tema: "claro" | "grafite" = "claro") {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const caminho = test.info().project.name.endsWith("next")
    ? "vitrine/confirmacao"
    : "vitrine-confirmacao.html";
  await page.goto(caminho);
  if (tema === "grafite") await page.getByRole("button", { name: "Tema: claro" }).click();
  await page.getByRole("button", { name: quadro, exact: true }).click();
  const janela = page.getByRole("dialog");
  await expect(janela).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return janela;
}

const feitas = (page: Page) => page.locator('output[aria-label="Ações pedidas"]');

/** Caixas medidas a partir do canto da janela. */
const caixas = (page: Page) =>
  page.getByRole("dialog").evaluate((janela) => {
    const origem = janela.getBoundingClientRect();
    const caixa = (el: Element | null | undefined) => {
      const c = el?.getBoundingClientRect();
      return c
        ? {
            x: Math.round(c.x - origem.x),
            y: Math.round(c.y - origem.y),
            l: Math.round(c.width),
            a: Math.round(c.height),
          }
        : null;
    };
    const um = (seletor: string) => caixa(janela.querySelector(seletor));
    const todos = (seletor: string) => [...janela.querySelectorAll(seletor)].map(caixa);
    return {
      janela: caixa(janela),
      raio: getComputedStyle(janela).borderTopLeftRadius,
      titulo: um("h2"),
      origem: um(".confirmacao-origem"),
      objeto: um(".confirmacao-objeto"),
      rotulos: todos("dt"),
      valores: todos("dd"),
      pares: um(".confirmacao-pares"),
      consequencia: um(".confirmacao-consequencia p"),
      rodape: um(".dialogo-rodape"),
      botoes: todos(".dialogo-rodape button"),
    };
  });

const perto = (
  achada: Record<string, number> | null | undefined,
  esperada: Record<string, number>,
) => {
  for (const [lado, valor] of Object.entries(esperada))
    expect(
      Math.abs((achada?.[lado] ?? -99) - valor),
      `${lado} de ${JSON.stringify(achada)}`,
    ).toBeLessThanOrEqual(1);
};

test("6-53 · as medidas do quadro, com as quatro linhas", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await abrir(page, "Proposta");
  const medidas = await caixas(page);

  // MS-01 usa o raio do diálogo, intervalos de 24 px e linha de seção de 28 px.
  expect(medidas.raio).toBe("24px");
  perto(medidas.janela, { l: 484, a: 458 });
  perto(medidas.titulo, { x: 28, y: 25, a: 31 });
  perto(medidas.origem, { x: 28, y: 80, a: 20 });
  perto(medidas.objeto, { x: 28, y: 124, l: 428, a: 28 });
  expect(medidas.valores).toHaveLength(4);
  for (const [linha, y] of [176, 208, 240, 272].entries()) {
    perto(medidas.rotulos[linha], { x: 28 });
    perto(medidas.valores[linha], { x: 216, y, a: 20 });
  }
  perto(medidas.pares, { x: 28, l: 428 });
  perto(medidas.consequencia, { x: 28, y: 331 });
  perto(medidas.rodape, { y: 375, a: 83 });
  perto(medidas.botoes[0], { x: 24, y: 397, l: 111, a: 40 });
  perto(medidas.botoes[1], { x: 290, y: 397, l: 170, a: 40 });
});

test("o foco começa em Cancelar, e Enter não confirma", async ({ page }) => {
  const janela = await abrir(page, "Proposta");
  await expect(janela.getByRole("button", { name: "Cancelar" })).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(feitas(page)).toHaveText("cancelar");
});

test("fechar não confirma nem cancela, pelo X e pelo Esc", async ({ page }) => {
  const janela = await abrir(page, "Proposta");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela).toBeHidden();
  await page.getByRole("button", { name: "Proposta", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();
  await expect(feitas(page)).toHaveText("");
});

test("conteúdo novo tira o foco do botão que confirma", async ({ page }) => {
  const janela = await abrir(page, "Muda ao confirmar");
  await janela.getByRole("button", { name: "Concluir nos dois" }).focus();
  await page.keyboard.press("Enter");

  await expect(janela.getByRole("status")).toContainText("A tarefa mudou no ClickUp.");
  await expect(janela.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(feitas(page)).toHaveText("confirmar, cancelar");
});

test("irreversível avisa antes dos botões", async ({ page }) => {
  const janela = await abrir(page, "Irreversível");
  await expect(janela.getByText("Não é possível desfazer esta ação.")).toBeVisible();
  await expect(janela.getByRole("button", { name: "Enviar" })).toBeVisible();
});

test("vencida pede nova conferência, e não deixa confirmar", async ({ page }) => {
  const janela = await abrir(page, "Vencida");
  await expect(janela.getByRole("status")).toContainText("Passaram 10 minutos.");
  await expect(janela.getByRole("button", { name: "Concluir nos dois" })).toHaveCount(0);

  await janela.getByRole("button", { name: "Conferir de novo" }).click();

  await expect(feitas(page)).toHaveText("conferir de novo");
});

test("voltou sem ter saído: diz que nada mudou e pede nova conferência", async ({ page }) => {
  const janela = await abrir(page, "Nada saiu");

  await expect(janela.getByRole("status")).toContainText(
    "Nada mudou no ClickUp. Confira de novo antes de confirmar.",
  );
  await expect(janela.getByRole("button", { name: "Conferir de novo" })).toBeVisible();
});

test("versão mudou mostra o que mudou", async ({ page }) => {
  const janela = await abrir(page, "Versão mudou");
  await expect(janela.getByText("Na proposta anterior: Em andamento")).toBeVisible();
  await expect(janela.getByRole("button", { name: "Concluir nos dois" })).toBeVisible();
});

test("o provedor, o artigo e o verbo vêm de fora", async ({ page }) => {
  const janela = await abrir(page, "Agenda");
  await expect(janela.getByRole("status")).toContainText("O compromisso mudou na Agenda.");
  await expect(janela.getByRole("button", { name: "Remarcar" })).toBeVisible();
  await expect(janela).not.toContainText("ClickUp");
});

test("incerta gira só enquanto confere, e não oferece reenvio", async ({ page }) => {
  let janela = await abrir(page, "Incerta");
  await expect(janela.getByRole("status")).toContainText("Estamos conferindo no ClickUp.");
  await expect(janela.locator(".icone--girar")).toHaveCount(1);
  await expect(janela.locator(".dialogo-rodape button")).toHaveText(["Fechar"]);

  janela = await abrir(page, "Incerta entre tentativas");
  await expect(janela.getByRole("status")).toContainText("Vamos conferir de novo no ClickUp.");
  await expect(janela.locator(".icone--girar")).toHaveCount(0);
});

test("recusada diz o motivo conhecido e só fecha", async ({ page }) => {
  const janela = await abrir(page, "Recusada");
  await expect(janela.getByRole("status")).toContainText(
    "O ClickUp recusou a alteração. A conta não pode mudar esta tarefa.",
  );
  await expect(janela.locator(".dialogo-rodape button")).toHaveText(["Fechar"]);
  await expect(janela.locator(".dialogo-rodape button")).toBeFocused();
});

test("a conferir à mão: só a pessoa decide, e o foco não começa em decisão", async ({ page }) => {
  const janela = await abrir(page, "A conferir à mão");
  await expect(janela.getByRole("status")).toContainText(
    "Não foi possível confirmar o resultado. Confira a tarefa no ClickUp antes de decidir.",
  );
  await expect(janela.getByRole("button", { name: "Fechar" })).toBeFocused();

  await janela.getByRole("button", { name: "Encerrar" }).click();
  await janela.getByRole("button", { name: "Propor de novo" }).click();

  await expect(feitas(page)).toHaveText("encerrar, propor de novo");
});

test("enquanto o serviço ainda pode concluir, diz a hora e não oferece propor", async ({
  page,
}) => {
  const janela = await abrir(page, "Ainda pode concluir");
  await expect(janela.getByRole("status")).toContainText(
    "O ClickUp ainda pode concluir esta ação. Você poderá propor de novo a partir das 14:30.",
  );
  await expect(janela.locator(".dialogo-rodape button")).toHaveText(["Encerrar"]);
  await expect(janela.getByRole("button", { name: "Fechar" })).toBeFocused();

  await janela.getByRole("button", { name: "Encerrar" }).click();

  await expect(feitas(page)).toHaveText("encerrar");
});

test("serviço sem prazo conhecido não promete hora", async ({ page }) => {
  const janela = await abrir(page, "Ainda pode concluir, sem hora");
  await expect(janela.getByRole("status")).toContainText(
    "O ClickUp ainda pode concluir esta ação. Confira a tarefa no ClickUp antes de encerrar.",
  );
  await expect(janela.getByRole("status")).not.toContainText("a partir");
  await expect(janela.locator(".dialogo-rodape button")).toHaveText(["Encerrar"]);
});

test("feita mostra o resultado", async ({ page }) => {
  const janela = await abrir(page, "Feita");
  await expect(janela.getByRole("status")).toContainText("A alteração foi feita no ClickUp.");
});

test("sem rede não confirma", async ({ page }) => {
  const janela = await abrir(page, "Sem rede");
  await expect(janela.getByRole("status")).toContainText("Sem conexão.");
  const confirmar = janela.getByRole("button", { name: "Concluir nos dois" });
  await expect(confirmar).toBeDisabled();
  await confirmar.click({ force: true });
  await expect(feitas(page)).toHaveText("");
});

test("janela baixa: o miolo rola, e os botões continuam à vista", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  const janela = await abrir(page, "Texto longo");

  await expect(janela.getByRole("button", { name: "Cancelar" })).toBeInViewport({ ratio: 1 });
  await expect(janela.getByRole("button", { name: "Salvar nos dois" })).toBeInViewport({
    ratio: 1,
  });
  const miolo = await janela.locator(".dialogo-corpo").evaluate((el) => ({
    rola: el.scrollHeight > el.clientHeight,
    sobraLateral: el.scrollWidth - el.clientWidth,
    reticencias: [...el.querySelectorAll("*")].some(
      (item) => getComputedStyle(item).textOverflow === "ellipsis",
    ),
  }));
  expect(miolo).toEqual({ rola: true, sobraLateral: 0, reticencias: false });
});

test("em janela baixa, o aviso de que não dá para desfazer fica à vista", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  const janela = await abrir(page, "Longo e irreversível");

  await expect(janela.getByText("Não é possível desfazer esta ação.")).toBeInViewport({
    ratio: 1,
  });
});

const CAPTURADOS = [
  ["proposta", "Proposta"],
  ["irreversivel", "Irreversível"],
  ["texto-longo", "Texto longo"],
  ["vencida", "Vencida"],
  ["versao-mudou", "Versão mudou"],
  ["incerta", "Incerta"],
  ["incerta-entre-tentativas", "Incerta entre tentativas"],
  ["recusada", "Recusada"],
  ["a-conferir", "A conferir à mão"],
  ["ainda-pode-concluir", "Ainda pode concluir"],
  ["ainda-pode-concluir-sem-hora", "Ainda pode concluir, sem hora"],
  ["feita", "Feita"],
] as const;

for (const tema of ["claro", "grafite"] as const)
  for (const largura of [1440, 390] as const)
    test(`capturas e auditoria · ${tema} · ${largura}`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: 900 });
      for (const [arquivo, quadro] of CAPTURADOS) {
        await abrir(page, quadro, tema);
        await page.screenshot({
          path: `${CAPTURAS}/${arquivo}-${tema}-${largura}-${test.info().project.name}.png`,
        });
        // A auditoria confere o contorno de foco, que só aparece depois de uma tecla.
        await page.keyboard.press("Tab");
        expect(await auditarPagina(page, "dialog"), quadro).toEqual([]);
      }
    });
