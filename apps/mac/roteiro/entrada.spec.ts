/** A primeira tela do app: sem conta, cada estado com o desenho de `/entrar`, nos dois temas. */
import { lerProduto } from "@app/base/produto";
import { expect, type Page, test } from "@playwright/test";
import { capturarParaAprovacao } from "../../web/roteiro/capturas.ts";

/** O tamanho mínimo da janela do app. */
const MINIMA = { width: 900, height: 600 };
const PADRAO = { width: 1280, height: 848 };

const titulo = (page: Page, nome: string) => page.getByRole("heading", { name: nome, exact: true });
const botoes = (page: Page) => page.getByRole("main").getByRole("button");

/** Marca em cima, cartão de 332 no meio, tudo dentro da menor janela e uma foto por tema. */
async function conferirDesenho(page: Page, estado: string) {
  const marca = page.getByRole("heading", { level: 1, name: lerProduto().nome });
  await expect(marca).toBeVisible();
  await expect(page.getByRole("contentinfo")).toHaveCount(0);
  for (const janela of [MINIMA, PADRAO]) {
    await page.setViewportSize(janela);
    const cartao = await page.locator("main.entrada .tela-estado").boundingBox();
    const topo = await marca.boundingBox();
    expect(cartao?.width).toBeCloseTo(332, 0);
    expect((cartao?.x ?? 0) + (cartao?.width ?? 0) / 2).toBeCloseTo(janela.width / 2, 0);
    // Centralizado também na altura: a sobra acima da marca é a mesma abaixo do cartão.
    const sobra = janela.height - ((cartao?.y ?? 0) + (cartao?.height ?? 0));
    expect(Math.abs((topo?.y ?? 0) - sobra)).toBeLessThanOrEqual(2);
    // Nada rola na menor janela.
    expect(
      await page.evaluate(() => [
        document.documentElement.scrollWidth <= innerWidth,
        document.documentElement.scrollHeight <= innerHeight,
      ]),
    ).toEqual([true, true]);
  }
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({ colorScheme: tema === "claro" ? "light" : "dark" });
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    for (const janela of [MINIMA, PADRAO]) {
      await page.setViewportSize(janela);
      await capturarParaAprovacao(page, {
        ticket: "ENTRADA-APP",
        titulo: "Entrada do app",
        tela: "Entrada do Mac",
        estado,
        tema,
        largura: janela.width,
      });
    }
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-mc-theme"));
}

test("estado sem conta: a assinatura do produto, clara no Grafite, também com texto maior", async ({
  page,
}) => {
  await page.goto("/?acesso=entrada");
  const { nome } = lerProduto();
  // O nome continua sendo o do título: quem o diz é o texto alternativo da imagem.
  const marca = page
    .getByRole("heading", { level: 1, name: nome })
    .getByRole("img", { name: nome });
  await expect(marca).toBeVisible();
  expect(await marca.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  for (const [tema, filtro] of [
    ["claro", "none"],
    ["grafite", "brightness(0) invert(1)"],
  ] as const) {
    await page.evaluate(
      (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
      tema,
    );
    await expect(marca).toHaveCSS("filter", filtro);
  }
  await page.setViewportSize(MINIMA);
  const caixa = await marca.boundingBox();
  expect(caixa?.width).toBeCloseTo(170, 0);
  expect((caixa?.x ?? 0) + (caixa?.width ?? 0) / 2).toBeCloseTo(MINIMA.width / 2, 0);
  // Texto em dobro, como no ⌘+: metade dos pontos na mesma janela. Nada sai pelos lados.
  await page.setViewportSize({ width: MINIMA.width / 2, height: MINIMA.height / 2 });
  await expect(marca).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
});

test("estado sem conta: entrar é a ação principal, pelo teclado", async ({ page, browserName }) => {
  await page.goto("/?acesso=entrada");
  const chegada = titulo(page, "Entre na sua conta");
  await expect(chegada).toBeFocused();
  await expect(
    page.getByText("A entrada abre no navegador do Mac. Ao terminar, volte para o app."),
  ).toBeVisible();
  await expect(botoes(page)).toHaveText(["Entrar", "Criar conta"]);
  const entrar = page.getByRole("button", { name: "Entrar", exact: true });
  await expect(entrar).toHaveClass(/botao--horizonte/);
  // "Criar conta" fica ao lado, e não embaixo.
  const principal = await entrar.boundingBox();
  const outra = await page.getByRole("button", { name: "Criar conta" }).boundingBox();
  expect(outra?.y).toBeCloseTo(principal?.y ?? 0, 0);
  expect(outra?.x ?? 0).toBeGreaterThan(principal?.x ?? 0);
  await conferirDesenho(page, "sem conta");

  // O WebKit só leva o Tab aos botões com a tecla Option.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(entrar).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(titulo(page, "Continue no navegador")).toBeFocused();
});

test("estado sem conta: esperando o navegador, e a entrada cancelada", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(titulo(page, "Continue no navegador")).toBeFocused();
  await expect(page.getByRole("status")).toContainText("Termine a entrada");
  await expect(botoes(page)).toHaveText(["Tentar de novo", "Cancelar", "Criar conta"]);
  await conferirDesenho(page, "esperando o navegador");

  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(titulo(page, "Entre na sua conta")).toBeFocused();
  await conferirDesenho(page, "entrada cancelada");

  await page.goto("/?acesso=entrada&aviso=recusada");
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.getByText("Você não autorizou o acesso.")).toBeVisible();
  await conferirDesenho(page, "acesso recusado");
});

test("estado sem conta: serviço deste Mac parado, com o caminho de ligar", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(globalThis, "__servicoDesteMac", { value: true }),
  );
  await page.goto("/?acesso=entrada&aviso=sem_internet");
  await expect(page.getByText("Serviço deste Mac parado.")).toBeVisible();
  await expect(page.getByText("Abra “Ligar o serviço”")).toBeVisible();
  await expect(botoes(page)).toHaveText(["Tentar de novo", "Criar conta"]);
  await conferirDesenho(page, "serviço parado");

  // A espera com o serviço parado tem o texto mais longo: também cabe.
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(titulo(page, "Continue no navegador")).toBeFocused();
  await conferirDesenho(page, "esperando com o serviço parado");
});

test("estado sem conta: sessão encerrada, acesso trancado e serviço sem endereço", async ({
  page,
}) => {
  await page.goto("/?acesso=pausado");
  await expect(titulo(page, "Pausado até entrar de novo")).toBeFocused();
  await expect(botoes(page)).toHaveText(["Entrar"]);
  await conferirDesenho(page, "sessão encerrada");

  await page.goto("/?acesso=trancado");
  await expect(titulo(page, "O acesso guardado não abriu")).toBeFocused();
  await expect(botoes(page)).toHaveText(["Continuar"]);
  await conferirDesenho(page, "acesso guardado não abriu");

  await page.goto("/?acesso=indisponivel");
  await expect(titulo(page, "Entrada ainda não disponível")).toBeFocused();
  await expect(botoes(page)).toHaveCount(0);
  await conferirDesenho(page, "sem serviço publicado");
});
