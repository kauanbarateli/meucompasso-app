/** A primeira tela do app: sem conta, entrar e criar conta na moldura, nos dois temas. */
import { lerProduto } from "@app/base/produto";
import { expect, type Page, test } from "@playwright/test";
import { capturarParaAprovacao } from "../../web/roteiro/capturas.ts";

/** O tamanho mínimo da janela do app. */
const MINIMA = { width: 900, height: 600 };
const PADRAO = { width: 1280, height: 848 };
const NOVA = "Que bom ter você aqui";
const NOTA = "Este app mantém o acesso neste Mac e abre o Cofre quando a conta tiver acesso.";

const titulo = (page: Page, nome: string) => page.getByRole("heading", { name: nome, exact: true });
const botoes = (page: Page) => page.getByRole("main").getByRole("button");
const campo = (page: Page, rotulo: string) => page.getByLabel(rotulo, { exact: true });
const botao = (page: Page, nome: string) => page.getByRole("button", { name: nome, exact: true });
const nadaRolaDeLado = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

/** A foto ao lado na janela normal, só a coluna na mínima, e uma imagem por tema. */
async function conferirDesenho(page: Page, estado: string) {
  for (const janela of [MINIMA, PADRAO]) {
    await page.setViewportSize(janela);
    await expect(page.locator(".moldura-painel")).toBeVisible({ visible: janela === PADRAO });
    await nadaRolaDeLado(page);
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

test("estado sem conta: a assinatura do produto, clara sobre a foto, também com texto maior", async ({
  page,
}) => {
  await page.setViewportSize(PADRAO);
  await page.goto("/?acesso=entrada");
  const marca = page.getByRole("img", { name: lerProduto().nome });
  await expect(marca).toHaveCount(1);
  expect(await marca.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const temas = async (grafite: string, claro: string) => {
    for (const [tema, filtro] of [
      ["claro", claro],
      ["grafite", grafite],
    ] as const) {
      await page.evaluate(
        (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
        tema,
      );
      await expect(marca).toHaveCSS("filter", filtro);
    }
  };
  // Sobre a foto ela é clara nos dois temas; na coluna, segue o tema.
  await temas("brightness(0) invert(1)", "brightness(0) invert(1)");
  await page.setViewportSize(MINIMA);
  await temas("brightness(0) invert(1)", "none");
  // Texto em dobro, como no ⌘+: metade dos pontos na mesma janela. Nada sai pelos lados.
  await page.setViewportSize({ width: MINIMA.width / 2, height: MINIMA.height / 2 });
  await expect(marca).toBeVisible();
  await nadaRolaDeLado(page);
  await expect(botao(page, "Entrar")).toBeVisible();
});

test("estado sem conta: entrar com a senha, pelo teclado", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await expect(titulo(page, NOVA)).toBeFocused();
  await expect(page.getByText(NOTA)).toBeVisible();
  await expect(page.getByRole("link", { name: "Criar uma conta" })).toBeVisible();
  await expect(botao(page, "Entrar pelo navegador")).toBeVisible();
  await conferirDesenho(page, "sem conta");

  const senha = campo(page, "Senha");
  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await senha.fill("senha sintética errada");
  await senha.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("E-mail ou senha incorretos.");
  // A senha sai da tela quando é enviada.
  await expect(senha).toHaveValue("");
  await expect(senha).toBeFocused();
  await conferirDesenho(page, "senha recusada");

  await senha.fill("frase sintética bem comprida");
  await senha.press("Enter");
  // A janela ficou, por ser a mesma conta: a tela segue para o Painel.
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("criar conta no app: dois passos, sem sair para o navegador", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await page.getByRole("link", { name: "Criar uma conta" }).click();
  await expect(titulo(page, "Crie sua conta")).toBeFocused();
  await conferirDesenho(page, "criar conta");

  await campo(page, "Nome").fill("Clara Sintética");
  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await page.getByRole("checkbox", { name: /li e aceito/i }).check();
  await botao(page, "Continuar").click();
  await expect(titulo(page, "Defina sua senha")).toBeFocused();
  await campo(page, "Senha").fill("frase sintética bem comprida");
  await campo(page, "Confirme a senha").fill("frase sintética bem comprida");
  await conferirDesenho(page, "definir senha");

  await botao(page, "Criar conta e continuar").click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("esqueci a senha no app: o pedido e o aviso, sem abrir o link", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await page.getByRole("link", { name: "Esqueci minha senha" }).click();
  await expect(titulo(page, "Recupere seu acesso")).toBeFocused();
  await conferirDesenho(page, "recuperar acesso");

  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await botao(page, "Enviar link de recuperação").click();
  await expect(titulo(page, "Confira seu e-mail")).toBeVisible();
  await expect(page.getByRole("link", { name: /abrir link/i })).toHaveCount(0);
  await conferirDesenho(page, "confira seu e-mail");
});

test("estado sem conta: esperando o navegador, e a entrada cancelada", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await botao(page, "Entrar pelo navegador").click();
  await expect(titulo(page, "Continue no navegador")).toBeFocused();
  await expect(page.getByRole("status")).toContainText("Termine a entrada");
  await expect(botoes(page)).toHaveText(["Tentar de novo", "Cancelar"]);
  await conferirDesenho(page, "esperando o navegador");

  await botao(page, "Cancelar").click();
  await expect(titulo(page, NOVA)).toBeFocused();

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
  await conferirDesenho(page, "serviço parado");

  // A espera com o serviço parado tem o texto mais longo: também cabe.
  await botao(page, "Entrar pelo navegador").click();
  await expect(titulo(page, "Continue no navegador")).toBeFocused();
  await conferirDesenho(page, "esperando com o serviço parado");
});

test("estado sem conta: sessão encerrada, acesso trancado e serviço sem endereço", async ({
  page,
}) => {
  await page.goto("/?acesso=pausado");
  await expect(titulo(page, "Pausado até entrar de novo")).toBeFocused();
  // Quem já tem acesso neste Mac volta a ele, e não a uma conta nova.
  await expect(page.getByRole("link", { name: "Criar uma conta" })).toHaveCount(0);
  await expect(botao(page, "Entrar pelo navegador")).toBeVisible();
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
