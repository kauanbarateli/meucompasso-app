/** A primeira tela do app: sem conta, entrar e criar conta na moldura, nos dois temas. */
import { expect, type Page, test } from "@playwright/test";
import { conferirDesenho, MINIMA, nadaRolaDeLado } from "./cartao-da-entrada.ts";

const NOVA = "Entrar";
const NOTA = "Este app mantém o acesso neste Mac e abre o Cofre quando a conta tiver acesso.";

const titulo = (page: Page, nome: string) => page.getByRole("heading", { name: nome, exact: true });
const botoes = (page: Page) => page.getByRole("main").getByRole("button");
const campo = (page: Page, rotulo: string) => page.getByLabel(rotulo, { exact: true });
const botao = (page: Page, nome: string) => page.getByRole("button", { name: nome, exact: true });

test("estado sem conta: a marca no cartão e as ações também com texto maior", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  const marca = page.locator(".moldura-alto img");
  await expect(marca).toBeVisible();
  await expect(page.locator(".moldura-painel")).toBeHidden();
  const navegador = botao(page, "Entrar pelo navegador");
  const criar = page.getByRole("link", { name: "Criar uma conta" });
  for (const acao of [navegador, criar, botao(page, "Termos"), botao(page, "Privacidade")]) {
    await expect(acao).toBeVisible();
    await expect(acao).toHaveCSS("min-height", "44px");
  }
  await expect(navegador).toHaveCSS(
    "color",
    await criar.evaluate((el) => getComputedStyle(el).color),
  );
  const recuperar = page.getByRole("link", { name: "Esqueci minha senha" });
  await expect(recuperar).toHaveCSS("text-decoration-line", "underline");
  await expect(navegador).toHaveClass(/botao--contorno/);
  await page.evaluate(() => document.fonts.ready);
  for (const janela of [{ width: 1280, height: 848 }, MINIMA]) {
    await page.setViewportSize(janela);
    await page.evaluate(() => window.scrollTo(0, 0));
    const caixa = await navegador.boundingBox();
    const cartao = await page.locator(".moldura-principal").boundingBox();
    if (!caixa || !cartao) throw new Error("Falta o botão ou o cartão de entrada.");
    expect(caixa.x).toBe(16);
    expect(caixa.y).toBe(16);
    expect(caixa.x + caixa.width < cartao.x || caixa.y + caixa.height < cartao.y).toBe(true);
    const senha = await campo(page, "Senha").boundingBox();
    const link = await recuperar.boundingBox();
    const enviar = await botao(page, "Entrar").boundingBox();
    if (!senha || !link || !enviar) throw new Error("Falta uma das ações da senha.");
    expect(link.y).toBeGreaterThanOrEqual(senha.y + senha.height);
    expect(link.y - (senha.y + senha.height)).toBeLessThanOrEqual(12);
    expect(link.y + link.height).toBeLessThanOrEqual(enviar.y);
  }
  // Texto em dobro, como no ⌘+: metade dos pontos na mesma janela. Nada sai pelos lados.
  await page.setViewportSize({ width: MINIMA.width / 2, height: MINIMA.height / 2 });
  await expect(marca).toBeVisible();
  await nadaRolaDeLado(page);
  await expect(botao(page, "Entrar")).toBeVisible();
});

test("estado sem conta: entrar com a senha, pelo teclado", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await expect(titulo(page, NOVA)).toBeFocused();
  await expect(page.getByText(NOTA)).toHaveCount(0);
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

test("estado sem conta: criar conta no app: dois passos, sem sair para o navegador", async ({
  page,
}) => {
  await page.goto("/?acesso=entrada");
  await page.getByRole("link", { name: "Criar uma conta" }).click();
  await expect(titulo(page, "Crie sua conta")).toBeFocused();
  await expect(page.getByText("Vamos enviar um link de confirmação.")).toBeVisible();
  await expect(page.getByText(NOTA)).toHaveCount(0);
  await expect(page.getByText("Você conecta o Google e o ClickUp depois, se quiser.")).toHaveCount(
    0,
  );
  await conferirDesenho(page, "criar conta");

  await campo(page, "Nome").fill("Clara Sintética");
  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await page.getByRole("checkbox", { name: /li e aceito/i }).check();
  await botao(page, "Continuar").click();
  await expect(titulo(page, "Defina sua senha")).toBeFocused();
  await campo(page, "Senha").fill("frase sintética bem comprida");
  await campo(page, "Confirme a senha").fill("frase sintética bem comprida");
  await expect(page.getByText(NOTA)).toHaveCount(0);
  await expect(page.getByText(/Prefira uma frase longa/)).toBeVisible();
  await conferirDesenho(page, "definir senha");

  await botao(page, "Criar conta e continuar").click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("estado sem conta: esqueci a senha no app: o pedido e o aviso, sem abrir o link", async ({
  page,
}) => {
  await page.goto("/?acesso=entrada");
  await page.getByRole("link", { name: "Esqueci minha senha" }).click();
  await expect(titulo(page, "Recupere seu acesso")).toBeFocused();
  await expect(page.getByText(NOTA)).toHaveCount(0);
  await conferirDesenho(page, "recuperar acesso");

  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await botao(page, "Enviar link de recuperação").click();
  await expect(titulo(page, "Confira seu e-mail")).toBeVisible();
  await expect(page.getByRole("link", { name: /abrir link/i })).toHaveCount(0);
  await conferirDesenho(page, "confira seu e-mail");
});

test("estado sem conta: serviço sem envio de e-mail: nada promete link, e o esqueci diz antes", async ({
  page,
}) => {
  await page.goto("/?acesso=entrada&envio=desligado");
  await page.getByRole("link", { name: "Criar uma conta" }).click();
  await expect(titulo(page, "Crie sua conta")).toBeFocused();
  const explicacao = "Use um e-mail ao qual você tenha acesso.";
  await expect(page.getByText(explicacao, { exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("link de confirmação");
  await conferirDesenho(page, "criar conta sem envio");

  await page.getByRole("link", { name: "Já tenho conta" }).click();
  await page.getByRole("link", { name: "Esqueci minha senha" }).click();
  await expect(titulo(page, "Ainda não dá para recuperar")).toBeFocused();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  // A política abre pela ponte: um link comum não sai da janela do app.
  await expect(botao(page, "política de privacidade")).toBeVisible();
  await conferirDesenho(page, "recuperar acesso sem envio");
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
  await expect(botoes(page)).toHaveText(["Continuar", "Entrar com a senha"]);
  await conferirDesenho(page, "acesso guardado não abriu");

  await page.goto("/?acesso=indisponivel");
  await expect(titulo(page, "Entrada ainda não disponível")).toBeFocused();
  await expect(botoes(page)).toHaveCount(0);
  await conferirDesenho(page, "sem serviço publicado");
});

const FRASE = "frase sintética bem comprida";

/** Do "Entrar" até a senha do cadastro. */
async function ateASenhaDoCadastro(page: Page, email: string) {
  await page.getByRole("link", { name: "Criar uma conta" }).click();
  await campo(page, "Nome").fill("Clara Sintética");
  await campo(page, "E-mail").fill(email);
  await page.getByRole("checkbox", { name: /li e aceito/i }).check();
  await botao(page, "Continuar").click();
  await campo(page, "Senha").fill(FRASE);
  await campo(page, "Confirme a senha").fill(FRASE);
}

async function preencherEntrada(page: Page) {
  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await campo(page, "Senha").fill(FRASE);
}

const recusar = (page: Page, recusa: Record<string, unknown>) =>
  page.evaluate((dada) => {
    window.ponteSimulada.recusaDaEntrada = dada;
  }, recusa);
const segurarEnvio = (page: Page) =>
  page.evaluate(() => {
    window.ponteSimulada.segurarEntrada = true;
  });
const cancelados = (page: Page) =>
  page.evaluate(
    () => window.ponteSimulada.pedidos.filter((tipo) => tipo === "cancelarEntrada").length,
  );
const noPainel = (page: Page) =>
  expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();

test("voltar ao primeiro passo apaga a senha digitada", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await ateASenhaDoCadastro(page, "clara@exemplo.invalid");
  await botao(page, "Revisar meu e-mail").click();
  await botao(page, "Continuar").click();
  await expect(campo(page, "Senha")).toHaveValue("");
  await expect(campo(page, "Confirme a senha")).toHaveValue("");
});

test("fuso recusado pelo serviço: o campo aparece", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await ateASenhaDoCadastro(page, "clara@exemplo.invalid");
  await expect(page.getByLabel("Fuso horário")).toHaveCount(0);
  await recusar(page, { code: "validacao", message: "Escolha o seu fuso.", campo: "fuso" });
  await botao(page, "Criar conta e continuar").click();
  await expect(page.getByLabel("Fuso horário")).toBeVisible();
  await expect(page.getByText("Escolha o seu fuso.")).toBeVisible();
});

test("e-mail em uso: Entrar leva o e-mail junto", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await ateASenhaDoCadastro(page, "repetida@exemplo.invalid");
  await botao(page, "Criar conta e continuar").click();
  const aviso = page.getByRole("alert");
  await expect(aviso).toContainText("Este e-mail já tem uma conta.");
  await aviso.getByRole("link", { name: "Entrar" }).click();
  await expect(titulo(page, NOVA)).toBeVisible();
  await expect(campo(page, "E-mail")).toHaveValue("repetida@exemplo.invalid");
  await expect(campo(page, "Senha")).toHaveValue("");
});

test("Conferir o endereço traz o e-mail enviado", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await page.getByRole("link", { name: "Esqueci minha senha" }).click();
  await campo(page, "E-mail").fill("clara@exemplo.invalid");
  await botao(page, "Enviar link de recuperação").click();
  await botao(page, "Conferir o endereço").click();
  await expect(campo(page, "E-mail")).toHaveValue("clara@exemplo.invalid");
});

test("o desafio do serviço aparece, e a resposta entra", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await preencherEntrada(page);
  await recusar(page, {
    code: "desafio",
    message: "Confirme que é você.",
    desafio: { token: "sintetico", pergunta: "Quanto é dois mais três?" },
  });
  await botao(page, "Entrar").click();
  const resposta = campo(page, "Quanto é dois mais três?");
  await expect(resposta).toBeFocused();
  await resposta.fill("5");
  await campo(page, "Senha").fill(FRASE);
  await botao(page, "Entrar").click();
  await noPainel(page);
});

test("texto novo pede a marca de novo, ali mesmo", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await preencherEntrada(page);
  await recusar(page, {
    code: "aceite",
    message: "Os textos mudaram. Leia e aceite para continuar.",
    textos: [
      { documento: "termos", versao: 2 },
      { documento: "privacidade", versao: 2 },
    ],
  });
  await botao(page, "Entrar").click();
  const aceite = page.getByRole("checkbox", { name: /li e aceito/i });
  await expect(aceite).toBeFocused();
  await aceite.check();
  await campo(page, "Senha").fill(FRASE);
  await botao(page, "Entrar").click();
  await noPainel(page);
});

test("sem internet na entrada: diz por quê e guarda o e-mail", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await preencherEntrada(page);
  await recusar(page, { code: "sem_internet", message: "Sem internet." });
  await botao(page, "Entrar").click();
  await expect(page.getByRole("alert")).toHaveText("Sem internet.");
  await expect(campo(page, "E-mail")).toHaveValue("clara@exemplo.invalid");
  await expect(campo(page, "Senha")).toHaveValue("");
});

test("enquanto envia: ler um texto não troca a tela, e Cancelar desiste", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await preencherEntrada(page);
  await expect(botao(page, "Cancelar")).toHaveCount(0);
  await segurarEnvio(page);
  await botao(page, "Entrar").click();

  await botao(page, "Termos").click();
  await expect(titulo(page, NOVA)).toBeVisible();
  await expect(campo(page, "E-mail")).toHaveValue("clara@exemplo.invalid");

  await botao(page, "Cancelar").click();
  await expect(botao(page, "Cancelar")).toHaveCount(0);
  await expect(campo(page, "Senha")).toBeFocused();
  await expect(botao(page, "Entrar")).toBeEnabled();
  expect(await cancelados(page)).toBe(1);
});

test("sair da tela enquanto envia cancela o pedido", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await preencherEntrada(page);
  await segurarEnvio(page);
  await botao(page, "Entrar").click();
  await page.getByRole("link", { name: "Criar uma conta" }).click();
  await expect(titulo(page, "Crie sua conta")).toBeVisible();
  expect(await cancelados(page)).toBe(1);
});

test("Cancelar o cadastro a caminho apaga a senha e devolve o passo", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await ateASenhaDoCadastro(page, "clara@exemplo.invalid");
  await segurarEnvio(page);
  await botao(page, "Criar conta e continuar").click();
  await botao(page, "Cancelar").click();
  await expect(botao(page, "Revisar meu e-mail")).toBeVisible();
  await expect(campo(page, "Senha")).toHaveValue("");
  expect(await cancelados(page)).toBe(1);
});

test("estado sem conta aberta: acesso trancado: entrar com a senha, sem passar pelo navegador", async ({
  page,
}) => {
  await page.goto("/?acesso=trancado");
  await botao(page, "Entrar com a senha").click();
  await expect(titulo(page, "Entrar com a senha")).toBeFocused();
  // Quem já tem acesso neste Mac volta a ele, e o navegador fica na tela anterior.
  await expect(page.getByRole("link", { name: "Criar uma conta" })).toHaveCount(0);
  await expect(botao(page, "Entrar pelo navegador")).toHaveCount(0);
  await conferirDesenho(page, "acesso trancado, com a senha");

  await botao(page, "Voltar").click();
  await expect(titulo(page, "O acesso guardado não abriu")).toBeFocused();
  await botao(page, "Entrar com a senha").click();
  await preencherEntrada(page);
  await botao(page, "Entrar").click();
  await noPainel(page);
});
