/** Do cadastro à primeira tarefa. Só na casca web: o app do Mac entra pelo navegador. */
import { randomBytes } from "node:crypto";
import type { Locator, Page, Route } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import {
  botaoDeCriar,
  preencherCadastro as preencher,
  preencherSenha,
} from "./cadastro-pela-tela.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Casca, expect, ouvirAvisosDeSaida, passarPelaConfiguracao, test } from "./casca.ts";
import { COMANDOS, type Envio, envios, guardado } from "./envios.ts";
import { lerDiaDoServico } from "./percurso-rodar.ts";

const TITULO = "Enviar uma proposta sintética";

/** O andamento da configuração também é comando: aqui contam os do primeiro registro. */
const doRegistro = (enviados: readonly Envio[]) =>
  enviados.filter(({ command }) => command !== "salvarOnboarding");

test.skip(({ casca }) => casca !== "next", "O cadastro é da casca web.");
test.use({ timezoneId: "America/Manaus", video: process.env.CAPTURAS === "1" ? "on" : "off" });

const novaPessoa = () => ({
  nome: "Clara Sintética",
  email: `${randomBytes(6).toString("hex")}@exemplo.invalid`,
  senha: `cavalo-${randomBytes(6).toString("hex")}`,
});

const aceite = (page: Page) => page.getByRole("checkbox", { name: /li e aceito/i });
const criar = (page: Page) => botaoDeCriar(page).click();
const continuar = (page: Page) => page.getByRole("button", { name: /continuar/i });

async function cadastrar(page: Page) {
  const pessoa = novaPessoa();
  await page.goto("/criar-conta");
  await preencher(page, pessoa);
  await criar(page);
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await passarPelaConfiguracao(page);
  return pessoa;
}

const titulo = (page: Page) => page.getByLabel("Título da tarefa");
const salvar = (page: Page) => page.getByRole("button", { name: "Salvar no painel" }).click();
const previa = (page: Page) => page.getByRole("region", { name: "Seu painel" });
const linhas = (page: Page) =>
  page
    .locator("section", { has: page.getByRole("heading", { name: "Tarefas de hoje" }) })
    .getByRole("listitem");

async function reterScriptsDaPagina(page: Page) {
  const liberar = Promise.withResolvers<void>();
  let retidos = 0;
  await page.route("**/_next/static/chunks/**", async (rota) => {
    if (rota.request().resourceType() === "script") {
      retidos++;
      await liberar.promise;
    }
    await rota.continue();
  });
  return {
    aguardar: () => expect.poll(() => retidos).toBeGreaterThan(0),
    liberar: () => liberar.resolve(),
  };
}

test("cadastro conserva o texto antes de hidratar", async ({ page }) => {
  const barrados: string[] = [];
  await page.exposeFunction("anotarScriptBarrado", (diretiva: string) => barrados.push(diretiva));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (evento) => {
      (
        window as unknown as { anotarScriptBarrado: (diretiva: string) => void }
      ).anotarScriptBarrado(evento.violatedDirective);
    });
  });
  const pessoa = novaPessoa();
  const scripts = await reterScriptsDaPagina(page);
  try {
    const resposta = await page.goto("/criar-conta", { waitUntil: "commit" });
    const politica = resposta?.headers()["content-security-policy"] ?? "";
    expect(politica).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    const numero = /'nonce-([^']+)'/.exec(politica)?.[1];
    expect(numero).toBeTruthy();
    await scripts.aguardar();
    await expect(page.locator("script[data-protecao-aceite]")).toHaveJSProperty("nonce", numero);
    const nome = page.getByLabel("Nome", { exact: true });
    await expect(nome).toBeEnabled();
    await expect(continuar(page)).toBeDisabled();
    await nome.fill(pessoa.nome);
    await page.getByLabel("E-mail", { exact: true }).fill(pessoa.email);
    await aceite(page).check();
    await nome.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/criar-conta$/);
  } finally {
    scripts.liberar();
  }
  await expect(continuar(page)).toBeEnabled();
  await expect(page.getByLabel("Nome", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Nome", { exact: true })).toHaveValue(pessoa.nome);
  await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(pessoa.email);
  await expect(aceite(page)).toBeChecked();
  expect(barrados.filter((diretiva) => diretiva.startsWith("script-src"))).toEqual([]);
  await continuar(page).click();
  await preencherSenha(page, pessoa.senha);
  const pedido = page.waitForRequest(
    (r) => r.url().endsWith("/api/conta") && r.method() === "POST",
  );
  await criar(page);
  expect((await pedido).postDataJSON()).toMatchObject({
    nome: pessoa.nome,
    email: pessoa.email,
    senha: pessoa.senha,
    // O fuso vem do aparelho: a tela não pergunta.
    fuso: "America/Manaus",
  });
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
});

test("o cadastro não aceita uma marca restaurada pelo navegador", async ({ page }) => {
  const scripts = await reterScriptsDaPagina(page);
  try {
    await page.goto("/criar-conta", { waitUntil: "commit" });
    await scripts.aguardar();
    await aceite(page).evaluate((elemento) => {
      if (elemento instanceof HTMLInputElement) elemento.checked = true;
    });
  } finally {
    scripts.liberar();
  }
  await expect(continuar(page)).not.toHaveAttribute("disabled");
  await expect(aceite(page)).not.toBeChecked();
});

test("primeira tarefa conserva o texto antes de hidratar", async ({ page }) => {
  await cadastrar(page);
  const scripts = await reterScriptsDaPagina(page);
  const campo = titulo(page);
  const botao = page.getByRole("button", { name: "Salvar no painel" });
  const enviados = envios(page);
  try {
    // Já com a conta, a página do primeiro registro chega pintada pelo serviço.
    await page.reload({ waitUntil: "commit" });
    await expect(page).toHaveURL(/\/primeiro-acesso$/);
    await scripts.aguardar();
    await expect(campo).toBeEnabled();
    await expect(botao).toBeDisabled();
    await campo.fill(TITULO);
    await campo.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/primeiro-acesso$/);
    expect(enviados).toHaveLength(0);
    const digitando = page.keyboard.type(" durante", { delay: 30 });
    scripts.liberar();
    await digitando;
  } finally {
    scripts.liberar();
  }
  await expect(botao).toBeEnabled();
  await expect(campo).toBeFocused();
  await expect(campo).toHaveValue(`${TITULO} durante`);
  await page.keyboard.type(" final");
  await expect(campo).toHaveValue(`${TITULO} durante final`);
  await expect(previa(page)).toContainText(`${TITULO} durante final`);
  await salvar(page);
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(linhas(page)).toHaveText([new RegExp(`${TITULO} durante final`)]);
  expect(enviados).toHaveLength(1);
  expect(await guardado(page)).toBeNull();
});

test("da entrada ao Painel com a primeira tarefa, sem abrir o e-mail", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByRole("link", { name: "Criar uma conta" }).click();
  await preencher(page, novaPessoa());
  const [cadastro] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith("/api/conta") && r.method() === "POST"),
    criar(page),
  ]);
  expect(cadastro.postDataJSON()).toMatchObject({ fuso: "America/Manaus" });

  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await passarPelaConfiguracao(page);
  await expect(previa(page)).toContainText("Sua tarefa vai aparecer aqui.");
  await titulo(page).fill(TITULO);
  await expect(previa(page)).toContainText(TITULO);
  await expect(previa(page)).toContainText("Prévia da tarefa");
  const [pedido] = await Promise.all([page.waitForRequest(COMANDOS), salvar(page)]);

  await expect(page).toHaveURL(ENDERECOS.painel);
  const inicio = Date.now();
  const linha = linhas(page);
  try {
    await expect(linha).toHaveCount(1);
    await expect(linha).toContainText(TITULO);
  } catch (erro) {
    const { entity_id } = pedido.postDataJSON();
    const [apareceuEmMs, leitura] = await Promise.all([
      linha
        .filter({ hasText: TITULO })
        .waitFor({ state: "visible", timeout: 5_000 })
        .then(
          () => Date.now() - inicio,
          () => null,
        ),
      page.request
        .get("/api/v1/consultas/tarefasDeHoje", {
          headers: { "x-app-account": pedido.headers()["x-app-account"] ?? "" },
          timeout: 3_000,
        })
        .then(async (resposta) => ({
          status: resposta.status(),
          contemTarefa: resposta.ok()
            ? (await resposta.json()).data.tarefas.some(
                ({ id }: { id: string }) => id === entity_id,
              )
            : null,
        }))
        .catch(() => null),
    ]);
    throw new Error(`Primeira tarefa após o prazo: ${JSON.stringify({ apareceuEmMs, leitura })}`, {
      cause: erro,
    });
  }
  await expect(linha).toContainText("Hoje");
  await capturarParaAprovacao(page, {
    ticket: "MC03-01",
    titulo: "Primeiro acesso",
    tela: "cadastro",
    estado: "fim",
    tema: "claro",
    largura: page.viewportSize()?.width ?? 1440,
  });
  await page.close();
});

test("a página pública mantém o acesso pelo navegador também no celular", async ({ page }) => {
  await page.goto(ENDERECOS.painel);
  const cabecalho = page.getByRole("banner");
  const entrar = cabecalho.getByRole("link", { name: "Entrar" });
  const criar = cabecalho.getByRole("link", { name: "Criar conta" });
  await expect(entrar).toHaveAttribute("href", "/entrar");
  await expect(criar).toHaveAttribute("href", "/criar-conta");
  const principal = page.getByRole("main").getByRole("link", { name: "Criar conta" });
  await expect(principal).toHaveCount(2);
  await expect(page.getByRole("main").getByRole("link", { name: "Entrar" })).toHaveCount(2);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(principal.first()).toBeVisible();
  await expect(entrar).toBeInViewport();
  await expect(criar).toBeInViewport();

  await page.setViewportSize({ width: 1440, height: 900 });
  await principal.first().click();
  await expect(page).toHaveURL(/\/criar-conta$/);
});

test("fazer depois leva ao Painel vazio e útil", async ({ page }) => {
  await cadastrar(page);
  await titulo(page).fill("Rascunho que se abandona");
  await page.getByRole("button", { name: "Fazer depois" }).click();

  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  expect(await guardado(page)).toBeNull();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await expect(page.getByRole("dialog", { name: "Nova tarefa" })).toBeVisible();
});

for (const acao of ["Salvar no painel", "Fazer depois"]) {
  test(`${acao} sai com rascunho sem aviso do navegador`, async ({ page, app }) => {
    await cadastrar(page);
    const avisos = ouvirAvisosDeSaida(page);
    const campo = titulo(page);
    await campo.fill(TITULO);
    await campo.click();
    const liberar = acao === "Salvar no painel" ? await app.segurarEnvio() : null;
    await page.getByRole("button", { name: acao, exact: true }).click();
    if (liberar) {
      try {
        await campo.focus();
        await campo.press("End");
        await page.keyboard.type(" e mais texto");
        await expect(campo).toHaveValue(TITULO);
        await expect(campo).toHaveJSProperty("readOnly", true);
      } finally {
        await liberar();
      }
    }
    await expect(page).toHaveURL(ENDERECOS.painel);
    expect(avisos).toEqual([]);
    if (liberar) await expect(linhas(page)).toContainText(TITULO);
    else await expect(linhas(page)).toHaveCount(0);
  });
}

test("ida interrompida ao Painel volta a proteger o texto novo", async ({ page }) => {
  await cadastrar(page);
  const campo = titulo(page);
  const avisos = ouvirAvisosDeSaida(page);
  await campo.click();
  await campo.fill("Texto antes de sair");
  const documento = await page.evaluate(() => performance.timeOrigin);
  let idas = 0;
  const painel = (url: URL) => url.pathname === ENDERECOS.painel;
  await page.route(
    painel,
    async (rota) => {
      // O navegador recebe a ida, mas a resposta sem conteúdo mantém o documento atual.
      await rota.fulfill({ status: 204 });
      idas++;
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Fazer depois" }).evaluate((elemento) => {
    if (elemento instanceof HTMLButtonElement) setTimeout(() => elemento.click());
  });
  await expect.poll(() => idas).toBe(1);

  await expect(page).toHaveURL("/primeiro-acesso");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documento);
  expect(avisos).toEqual([]);
  await expect(campo).toHaveValue("Texto antes de sair");
  await campo.fill("Outro texto por salvar");
  await page.evaluate(() => {
    setTimeout(() => window.location.reload());
  });
  await expect.poll(() => avisos).toEqual(["beforeunload"]);
  await expect(campo).toHaveValue("Outro texto por salvar");
});

test("quem veio do aplicativo termina o primeiro acesso sabendo voltar a ele", async ({ page }) => {
  await page.goto("/criar-conta?origem=app");
  await preencher(page, novaPessoa());
  await criar(page);
  await expect(page).toHaveURL(/\/primeiro-acesso\?origem=app$/);
  await passarPelaConfiguracao(page);
  await expect(page.getByText("Depois deste passo, volte ao aplicativo")).toBeVisible();

  await page.getByRole("button", { name: "Fazer depois" }).click();
  await expect(
    page.getByRole("heading", { name: "Conta pronta. Volte ao aplicativo." }),
  ).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "clique em Entrar" })).toBeVisible();
  await page.getByRole("link", { name: "Continuar no navegador" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("o primeiro acesso oferece só o que existe", async ({ page }) => {
  await cadastrar(page);

  const registro = page.getByRole("region", { name: "O que você quer organizar primeiro?" });
  for (const nome of ["Tarefa", "Leitura", "Conta", "Nota", "Hábito"]) {
    const seletor = registro.getByRole("button", { name: nome, exact: true });
    await expect(seletor).toBeVisible();
    await seletor.focus();
    await page.keyboard.press("Enter");
    await expect(seletor).toHaveAttribute("aria-pressed", "true");
    await expect(registro.getByRole("button", { name: "Fazer depois" })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Escolher perfil: Visão geral" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Personalizar painel" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Capturar/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /avisos/i }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /buscar/i }).first()).toBeVisible();
  await expect(page.locator(".painel-cabecalho > p").first()).toHaveText(/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/);
});

test("recarregar depois de o envio chegar leva ao Painel com uma tarefa", async ({ page }) => {
  await cadastrar(page);
  await titulo(page).fill(TITULO);
  await page.route(
    COMANDOS,
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  await salvar(page);
  await expect(page.locator("main").getByRole("alert")).toContainText("Sem resposta.");
  await page.reload();

  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(linhas(page)).toHaveCount(1);
  expect(await guardado(page)).toBeNull();
});

test("recarregar sem o envio ter chegado, e salvar de novo, deixa uma tarefa", async ({ page }) => {
  await cadastrar(page);
  const enviados = envios(page);
  await titulo(page).fill(TITULO);
  await page.route(COMANDOS, (rota) => rota.abort("connectionfailed"), { times: 1 });
  await salvar(page);
  await expect(page.locator(".primeiro-registro").getByRole("alert")).toBeVisible();
  await page.reload();

  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await expect(titulo(page)).toHaveValue("");
  expect(await guardado(page)).not.toContain("proposta");
  await titulo(page).fill(TITULO);
  await salvar(page);

  await expect(linhas(page)).toHaveCount(1);
  expect(enviados[1]?.entity_id).toBe(enviados[0]?.entity_id);
});

/** A primeira tarefa chega, a resposta se perde e a pessoa recarrega. */
async function primeiraSemResposta(page: Page, app: Casca) {
  await cadastrar(page);
  await titulo(page).fill(TITULO);
  await app.perderProximaResposta();
  await salvar(page);
  await expect(page.locator(".primeira-tarefa").getByRole("alert")).toBeVisible();
}

/** Distingue pedidos do documento antigo dos iniciados após a recarga. */
async function segurarPerguntaDaPaginaNova(page: Page) {
  const padrao = "**/api/v1/consultas/detalheDaTarefa**";
  const chegada = Promise.withResolvers<void>();
  const fim = Promise.withResolvers<"responder" | "abortar">();
  const pedidos = { paginaAnterior: 0, paginaNova: 0 };
  let primeiraNovaRetida = false;
  // Só o documento aberto pela recarga recebe a marca; o anterior não é alterado.
  await page.addInitScript(() => {
    const buscar = window.fetch.bind(window);
    window.fetch = (entrada, opcoes) => {
      const endereco =
        typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
      if (new URL(endereco, location.href).pathname !== "/api/v1/consultas/detalheDaTarefa") {
        return buscar(entrada, opcoes);
      }
      const pedido = new Request(entrada, opcoes);
      pedido.headers.set("x-roteiro-documento", "apos-recarregar");
      return buscar(pedido);
    };
  });
  const interceptar = async (rota: Route) => {
    const nova = rota.request().headers()["x-roteiro-documento"] === "apos-recarregar";
    if (!nova) {
      pedidos.paginaAnterior++;
      return rota.continue();
    }
    pedidos.paginaNova++;
    if (primeiraNovaRetida) return rota.continue();
    primeiraNovaRetida = true;
    chegada.resolve();
    const desfecho = await fim.promise;
    // A navegação pode ter fechado a requisição enquanto ela era mantida em espera.
    await (desfecho === "responder" ? rota.continue() : rota.abort()).catch(() => {});
  };
  await page.route(padrao, interceptar);
  return {
    pedidos,
    aguardar: () => chegada.promise,
    responder: () => fim.resolve("responder"),
    encerrar: async () => {
      fim.resolve("abortar");
      await page.unroute(padrao, interceptar);
    },
  };
}

test.describe("primeiro acesso: escrever antes de a tela saber do envio antigo", () => {
  const AVISO = `Sua tarefa ‘${TITULO}’ já foi salva.`;
  const aviso = (page: Page) => page.locator(".primeira-tarefa").getByRole("alert");

  async function recarregarSemSaber(page: Page, app: Casca) {
    await primeiraSemResposta(page, app);
    const responder = await app.segurarPergunta();
    await page.reload();
    return responder;
  }

  test("uma letra antes da resposta não vira segunda tarefa", async ({ page, app }) => {
    const responder = await recarregarSemSaber(page, app);
    await titulo(page).pressSequentially("E");
    await responder();
    await expect(aviso(page)).toHaveText(AVISO);

    await titulo(page).fill(TITULO);
    await salvar(page);
    await expect(page).toHaveURL(ENDERECOS.painel);
    await expect(linhas(page)).toHaveCount(1);
  });

  test("com outro título, avisa junto do campo e grava outra", async ({ page, app }) => {
    const responder = await recarregarSemSaber(page, app);
    await titulo(page).fill("Ligar para o Davi");
    await salvar(page);
    const botao = page.getByRole("button", { name: "Salvar no painel" });
    await expect(botao).toHaveAttribute("aria-busy", "true");
    await responder();

    await expect(aviso(page)).toHaveText(AVISO);
    await expect(titulo(page)).toHaveAccessibleDescription(AVISO);
    await salvar(page);
    await expect(page).toHaveURL(ENDERECOS.painel);
    await expect(linhas(page)).toHaveCount(2);
    await expect(linhas(page)).toContainText([TITULO, "Ligar para o Davi"]);
  });

  test("campo vazio e focado confirma a tarefa antiga ao receber a resposta", async ({
    page,
    app,
  }) => {
    await primeiraSemResposta(page, app);
    const pergunta = await segurarPerguntaDaPaginaNova(page);
    try {
      await page.reload();
      await pergunta.aguardar();
      await expect(titulo(page)).toHaveValue("");
      await titulo(page).focus();
      await expect(titulo(page)).toBeFocused();
      pergunta.responder();
      await expect(page).toHaveURL(ENDERECOS.painel);
      await expect(linhas(page)).toHaveCount(1);
      await expect(linhas(page)).toContainText([TITULO]);
    } finally {
      await pergunta.encerrar();
    }
  });

  test("salvar o mesmo título depois do aviso confirma a tarefa antiga", async ({ page, app }) => {
    const enviados = envios(page);
    await primeiraSemResposta(page, app);
    const pergunta = await segurarPerguntaDaPaginaNova(page);
    try {
      await page.reload();
      await pergunta.aguardar();
      await titulo(page).fill(TITULO);
      await titulo(page).focus();
      pergunta.responder();
      await expect(aviso(page)).toHaveText(AVISO);
      await expect(titulo(page)).toHaveValue(TITULO);
      await salvar(page);
      await expect(page).toHaveURL(ENDERECOS.painel);
      await expect(linhas(page)).toHaveCount(1);
      await expect(linhas(page)).toContainText([TITULO]);
      expect(doRegistro(enviados)).toHaveLength(1);
    } finally {
      await pergunta.encerrar();
    }
  });

  test("resposta durante a digitação preserva o título diferente antes de salvar", async ({
    page,
    app,
  }) => {
    await primeiraSemResposta(page, app);
    const pergunta = await segurarPerguntaDaPaginaNova(page);
    try {
      await page.reload();
      await pergunta.aguardar();
      await titulo(page).pressSequentially("Outra");
      pergunta.responder();
      await expect(aviso(page)).toHaveText(AVISO);
      await expect(page).toHaveURL(/\/primeiro-acesso$/);
      await expect(titulo(page)).toHaveValue("Outra");
      await titulo(page).pressSequentially(" tarefa sintética");
      await expect(titulo(page)).toHaveValue("Outra tarefa sintética");
      await salvar(page);
      await expect(page).toHaveURL(ENDERECOS.painel);
      await expect(linhas(page)).toHaveCount(2);
      await expect(linhas(page)).toContainText([TITULO, "Outra tarefa sintética"]);
    } finally {
      await pergunta.encerrar();
    }
  });

  test("resposta durante a edição do mesmo título não interrompe a digitação", async ({
    page,
    app,
  }) => {
    await primeiraSemResposta(page, app);
    const pergunta = await segurarPerguntaDaPaginaNova(page);
    try {
      await page.reload();
      await pergunta.aguardar();
      await titulo(page).fill(TITULO);
      await titulo(page).focus();
      await titulo(page).press("End");
      pergunta.responder();
      await expect(aviso(page)).toHaveText(AVISO);
      await expect(page).toHaveURL(/\/primeiro-acesso$/);
      await expect(titulo(page)).toHaveValue(TITULO);
      await titulo(page).pressSequentially(" atualizada");
      await expect(titulo(page)).toHaveValue(`${TITULO} atualizada`);
      await salvar(page);
      await expect(page).toHaveURL(ENDERECOS.painel);
      await expect(linhas(page)).toHaveCount(2);
      await expect(linhas(page)).toContainText([TITULO, `${TITULO} atualizada`]);
    } finally {
      await pergunta.encerrar();
    }
  });

  test("sem resposta à pergunta, salvar espera um limite e reaproveita o envio", async ({
    page,
    app,
  }) => {
    const enviados = envios(page);
    await test.step("Criar a conta e perder a resposta do primeiro envio", async () => {
      await primeiraSemResposta(page, app);
    });
    const pergunta = await segurarPerguntaDaPaginaNova(page);
    try {
      await test.step("Recarregar com a pergunta sem resposta", async () => {
        await page.reload();
        await pergunta.aguardar();
        expect(pergunta.pedidos.paginaNova).toBe(1);
      });
      await test.step("Preencher o título", async () => {
        await titulo(page).fill(TITULO);
      });
      let inicioDoSalvar = 0;
      await test.step("Salvar aguardando o limite", async () => {
        inicioDoSalvar = Date.now();
        await salvar(page);
        await expect(page.getByRole("button", { name: "Salvar no painel" })).toHaveAttribute(
          "aria-busy",
          "true",
        );
        expect(doRegistro(enviados)).toHaveLength(1);
      });
      await test.step("Conferir o Painel e o identificador reaproveitado", async () => {
        await expect(page).toHaveURL(ENDERECOS.painel, { timeout: 12_000 });
        expect(Date.now() - inicioDoSalvar).toBeGreaterThanOrEqual(5_000);
        await expect(linhas(page)).toHaveCount(1);
        const registro = doRegistro(enviados);
        expect(registro.length).toBeGreaterThanOrEqual(2);
        expect(new Set(registro.map((envio) => envio.entity_id)).size).toBe(1);
      });
    } finally {
      await test.info().attach("consultas-por-documento", {
        body: Buffer.from(JSON.stringify(pergunta.pedidos)),
        contentType: "application/json",
      });
      await pergunta.encerrar();
    }
  });
});

test("a resposta do cadastro que se perde: tentar de novo entra na conta", async ({ page }) => {
  const pessoa = novaPessoa();
  await page.goto("/criar-conta");
  await preencher(page, pessoa);
  await page.route(
    "**/api/conta",
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  await criar(page);
  await expect(page.locator("main").getByRole("alert")).toContainText("Sem resposta.");
  await expect(page.getByLabel("E-mail")).toHaveValue(pessoa.email);
  await criar(page);

  await expect(page).toHaveURL(/\/primeiro-acesso$/);
});

test("e-mail já usado oferece entrar, sem dizer de quem é", async ({ page }) => {
  const pessoa = await cadastrar(page);
  await page.waitForLoadState("networkidle");
  await page.context().clearCookies();
  await page.goto("/criar-conta");
  await preencher(page, { ...pessoa, nome: "Outra Pessoa", senha: "outra-senha-7" });
  await criar(page);

  const aviso = page.locator("main").getByRole("alert");
  await expect(aviso).toHaveText("Este e-mail já tem cadastro. Entre com a sua senha.Entrar");
  await aviso.getByRole("link", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/entrar$/);
});

test("senha recusada tem orientação e o foco vai para ela", async ({ page }) => {
  await page.goto("/criar-conta");
  await preencher(page, { ...novaPessoa(), senha: "password" });
  await criar(page);

  const senha = page.getByLabel("Senha", { exact: true });
  await expect(senha).toBeFocused();
  await expect(senha).toHaveAttribute("aria-invalid", "true");
  await expect(senha).toHaveAccessibleDescription(
    /Essa senha é fácil de adivinhar ou já vazou. Escolha outra./,
  );
});

/**
 * Onde cada coisa começa e quanto mede, contado da borda de fora do bloco. O texto entra
 * pela posição da primeira letra e pela altura da linha.
 */
async function medir(page: Page, bloco: string, pecas: Record<string, string>) {
  return page.evaluate(
    ({ bloco, pecas }) => {
      const origem = document.querySelector(bloco)?.getBoundingClientRect();
      if (!origem) throw new Error(bloco);
      return Object.fromEntries(
        Object.entries(pecas).map(([nome, seletor]) => {
          const [onde, modo] = seletor.split("|");
          const elemento = document.querySelector(`${bloco} ${onde}`);
          if (!elemento) throw new Error(seletor);
          const caixa = elemento.getBoundingClientRect();
          let { left, top } = caixa;
          if (modo === "texto") {
            const estilo = getComputedStyle(elemento);
            const trecho = document.createRange();
            const no = [...elemento.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
            trecho.selectNodeContents(no ?? elemento);
            left = trecho.getBoundingClientRect().left;
            top += Number.parseFloat(estilo.borderTopWidth);
            top += Number.parseFloat(estilo.paddingTop);
          }
          const valores = [left - origem.left, top - origem.top, caixa.width, caixa.height];
          return [nome, valores.map(Math.round)];
        }),
      );
    },
    { bloco, pecas },
  );
}

test("primeiro registro e prévia usam o título do Painel e ações de 44 px", async ({ page }) => {
  await cadastrar(page);
  await titulo(page).fill(TITULO);
  await page.evaluate(() => document.fonts.ready);
  const posicao = (medidas: Record<string, number[]>) =>
    Object.fromEntries(Object.entries(medidas).map(([nome, [x, y]]) => [nome, [x, y]]));

  const esquerda = await medir(page, ".primeiro-registro", {
    titulo: "h2",
    apoio: "> p",
    rotulo: "label",
    campo: "input",
    salvar: "button[type=submit]",
    depois: ".primeira-tarefa-pular",
  });
  expect(posicao(esquerda)).toMatchObject({
    titulo: [32, 28],
    apoio: [33, 71],
  });
  // Os seletores acrescentam uma linha antes do formulário.
  expect(esquerda.rotulo?.[1] ?? 0).toBeGreaterThan(126);
  expect(esquerda.campo).toEqual([32, expect.any(Number), 588, 44]);
  expect(esquerda.salvar).toEqual([32, expect.any(Number), 167, 44]);
  expect(esquerda.depois).toEqual([221, expect.any(Number), 136, 44]);
  expect(esquerda.campo?.[1] ?? 0).toBeGreaterThan(esquerda.rotulo?.[1] ?? 0);
  expect(esquerda.salvar?.[1] ?? 0).toBeGreaterThan(esquerda.campo?.[1] ?? 0);
  expect(Math.abs((esquerda.depois?.[1] ?? 0) - (esquerda.salvar?.[1] ?? 0))).toBeLessThan(4);

  const direita = await medir(page, ".primeira-previa", {
    icone: "h2 svg",
    seuPainel: "h2|texto",
    primeiroDivisor: "h2",
    semana: ".primeira-semana",
    segundoDivisor: "h3",
    iconeDeHoje: "h3 svg",
    tarefasDeHoje: "h3|texto",
    caixa: ".primeira-previa-caixa",
    titulo: ".primeira-previa-tarefa p",
    nota: ".primeira-previa-nota",
  });
  expect(direita.icone).toEqual([23, 22, 20, 20]);
  // Na nova prévia há 24 px entre o título da área e a tarefa.
  expect(posicao(direita)).toMatchObject({
    seuPainel: [53, 18],
    iconeDeHoje: [27, 215],
    tarefasDeHoje: [58, 210],
    caixa: [26, 264],
    titulo: [60, 262],
    nota: [60, 294],
  });
  // Os divisores têm 440; o de cima é a base do cabeçalho, e o de baixo, o topo do título.
  expect(direita.primeiroDivisor).toEqual([23, 18, 440, 46]);
  expect(direita.segundoDivisor?.slice(0, 3)).toEqual([23, 180, 440]);
  expect(direita.semana).toEqual([20, 84, 446, 65]);
  // Quadros 5-206 a 5-230: em cada célula, a caixa do dia começa em 24 e sobram 3.
  const dias = await page.locator(".primeira-semana li").evaluateAll((celulas) =>
    celulas.map((celula) => {
      const fora = celula.getBoundingClientRect();
      const dia = celula.querySelector(".primeira-semana-dia")?.getBoundingClientRect();
      if (!dia) throw new Error("célula sem dia");
      return [Math.round(dia.top - fora.top), Math.round(fora.bottom - dia.bottom)];
    }),
  );
  expect(dias).toEqual(Array(7).fill([24, 3]));

  const letra = (seletor: string) =>
    page
      .locator(seletor)
      .first()
      .evaluate((el) => {
        const estilo = getComputedStyle(el);
        return `${estilo.fontWeight} ${estilo.fontSize}/${estilo.lineHeight}`;
      });
  expect(await letra(".primeiro-registro h2")).toBe("700 30px/36px");
  expect(await letra(".primeira-semana-dia")).toBe("600 17px/38px");
  expect(await letra(".primeira-previa h3")).toBe("700 20px/28px");
  expect(await letra(".primeira-previa-tarefa p")).toBe("600 16px/24px");
  expect(await letra(".primeira-previa-nota")).toBe("500 14px/20px");
});

test("no cadastro, 8 da senha à ajuda e 16 da ajuda à confirmação", async ({ page }) => {
  await page.goto("/criar-conta");
  await preencher(page, novaPessoa());
  const caixa = async (seletor: string) => {
    const lida = await page.locator(seletor).boundingBox();
    if (!lida) throw new Error(seletor);
    return lida;
  };
  const senha = await caixa("#senha");
  const ajuda = await caixa("#senha-regra");
  const confirmacao = await caixa("label[for=confirmacao]");

  expect(Math.round(ajuda.y - (senha.y + senha.height))).toBe(8);
  expect(Math.round(confirmacao.y - (ajuda.y + ajuda.height))).toBe(16);
});

for (const tema of ["light", "dark"] as const) {
  test(`cadastro e primeiro acesso passam na auditoria, com capturas (${tema})`, async ({
    page,
    browserName,
  }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    const conferir = async (nome: string) => {
      await capturarParaAprovacao(
        page,
        {
          ticket: "MC03-01",
          titulo: "Primeiro acesso",
          tela: "cadastro",
          estado: nome,
          tema: tema === "dark" ? "grafite" : "claro",
          largura: page.viewportSize()?.width ?? 1440,
        },
        { fullPage: true },
      );
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, "main"), nome).toEqual([]);
    };

    await page.goto("/conheca");
    await page.evaluate(() => document.fonts.ready);
    await capturarParaAprovacao(page, {
      ticket: "MC03-01",
      titulo: "Primeiro acesso",
      tela: "cadastro",
      estado: "publica",
      tema: tema === "dark" ? "grafite" : "claro",
      largura: page.viewportSize()?.width ?? 1440,
    });
    expect(await auditarPagina(page), "página pública").toEqual([]);

    // O foco como o teclado o mostra, um controle por captura.
    const focar = async (alvo: Locator, nome: string) => {
      await alvo.focus();
      // O WebKit só leva o Tab a botões e ligações com a tecla Opção, como o Safari de fábrica.
      const opcao = browserName === "webkit" ? "Alt+" : "";
      await page.keyboard.press(`${opcao}Shift+Tab`);
      await page.keyboard.press(`${opcao}Tab`);
      await expect(alvo).toBeFocused();
      await capturarParaAprovacao(
        page,
        {
          ticket: "MC03-01",
          titulo: "Primeiro acesso",
          tela: "cadastro",
          estado: nome,
          tema: tema === "dark" ? "grafite" : "claro",
          largura: page.viewportSize()?.width ?? 1440,
        },
        { fullPage: true },
      );
    };

    await page.goto("/entrar");
    await expect(page.getByRole("link", { name: "Criar uma conta" })).toBeVisible();
    await conferir("entrada");
    await focar(page.getByRole("button", { name: "Entrar" }), "entrada-foco-entrar");

    await page.goto("/criar-conta");
    await expect(continuar(page)).not.toHaveAttribute("disabled");
    await conferir("criar-conta");
    const pessoa = novaPessoa();
    await preencher(page, pessoa);
    await focar(page.getByRole("link", { name: "Já tenho conta" }), "criar-conta-foco-entrar");
    await focar(botaoDeCriar(page), "criar-conta-foco-botao");
    await preencher(page, { ...pessoa, senha: "password" });
    await criar(page);
    await expect(page.getByLabel("Senha", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await conferir("criar-conta-senha-recusada");
    await preencher(page, pessoa);
    await criar(page);
    await passarPelaConfiguracao(page);

    await expect(previa(page)).toContainText("Sua tarefa vai aparecer aqui.");
    await conferir("primeiro-acesso-vazio");
    await titulo(page).fill(TITULO);
    await conferir("primeiro-acesso-preenchido");
  });
}

test("sem marcar o aceite não nasce conta, e ler os textos não apaga o digitado", async ({
  page,
  context,
}) => {
  const pessoa = novaPessoa();
  await page.goto("/criar-conta");
  await expect(aceite(page)).not.toBeChecked();
  await expect(continuar(page)).not.toHaveAttribute("disabled");
  await page.getByLabel("Nome", { exact: true }).fill(pessoa.nome);
  await page.getByLabel("E-mail", { exact: true }).fill(pessoa.email);

  // Enter pede o passo seguinte; sem o aceite, a tela diz o que falta.
  await page.getByLabel("E-mail", { exact: true }).press("Enter");

  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Marque que leu e aceita os termos e a política de privacidade.",
  );
  await expect(aceite(page)).toBeFocused();
  for (const [ligacao, endereco, texto] of [
    ["Ler os termos", "/termos", "Termos de uso"],
    ["Ler a política", "/privacidade", "Política de privacidade"],
  ] as const) {
    const aba = context.waitForEvent("page");
    await page.getByRole("link", { name: ligacao }).click();
    const lida = await aba;
    await expect(lida).toHaveURL(new RegExp(`${endereco}$`));
    await expect(lida.getByRole("heading", { level: 1, name: texto })).toBeVisible();
    await lida.close();
  }
  await expect(page.getByLabel("Nome")).toHaveValue(pessoa.nome);
  await expect(page.getByLabel("E-mail")).toHaveValue(pessoa.email);

  // Como o teclado mostra a tela, em cada tema e largura, numa página aberta de novo.
  for (const tema of ["light", "dark"] as const) {
    for (const [largura, altura] of [
      [320, 800],
      [1440, 900],
    ] as const) {
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await page.setViewportSize({ width: largura, height: altura });
      await page.goto("/criar-conta");
      await page.waitForLoadState("networkidle");
      const nome = `cadastro-${tema === "light" ? "claro" : "grafite"}-${largura}.png`;
      await capturarParaAprovacao(
        page,
        {
          ticket: "LG-03",
          titulo: "Entrada e cadastro",
          tela: nome.startsWith("entrada") ? "entrada" : "cadastro",
          estado: "normal",
          tema: tema === "dark" ? "grafite" : "claro",
          largura,
        },
        { fullPage: true },
      );
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, "main"), nome).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
    }
  }
  await preencher(page, pessoa);
  await criar(page);
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
});

for (const tema of ["light", "dark"] as const) {
  test(`capturas da entrada com o rodapé (${tema})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    for (const largura of [320, 1440]) {
      await page.setViewportSize({ width: largura, height: 800 });
      await page.goto("/entrar");
      await expect(page.getByRole("contentinfo").getByRole("link")).toHaveText([
        "Privacidade",
        "Termos",
      ]);
      await page.evaluate(() => document.fonts.ready);
      // A moldura de uma coluna mantém a gravura acima da marca nos dois temas.
      const principal = page.getByRole("main");
      const arte = principal.locator(".moldura-gravura img:visible");
      await expect(arte).toHaveCount(1);
      await expect(arte).toHaveClass(tema === "dark" ? "moldura-noite" : "moldura-dia");
      await expect(arte).toHaveJSProperty("naturalWidth", 860);
      await expect(principal.locator(".moldura-marca img:visible")).toHaveCSS("filter", "none");
      await expect(principal).toHaveCSS("width", largura === 320 ? "288px" : "468px");
      await expect(arte).toHaveCSS("height", "144px");
      const nome = `entrada-${tema === "light" ? "claro" : "grafite"}-${largura}.png`;
      await capturarParaAprovacao(
        page,
        {
          ticket: "LG-03",
          titulo: "Entrada e cadastro",
          tela: nome.startsWith("entrada") ? "entrada" : "cadastro",
          estado: "normal",
          tema: tema === "dark" ? "grafite" : "claro",
          largura,
        },
        { fullPage: true },
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
      expect(await auditarPagina(page, "footer"), nome).toEqual([]);
    }
  });
}

test("o desafio de cadastro é anunciado, preserva os campos e envia a resposta", async ({
  page,
}) => {
  let pedidos = 0;
  let enviado: unknown;
  await page.route("**/api/conta", async (rota) => {
    pedidos++;
    enviado = rota.request().postDataJSON();
    if (pedidos === 1) {
      await rota.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "desafio_necessario",
            message: "Resolva o desafio para continuar.",
            desafio: { token: "prova-sintetica", pergunta: "Quanto é cinco mais três?" },
          },
        }),
      });
      return;
    }
    await rota.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Ensaio recebido." } }),
    });
  });
  const pessoa = novaPessoa();
  await page.goto("/criar-conta");
  await preencher(page, pessoa);
  await criar(page);
  await expect(page.locator("form").getByRole("alert")).toContainText("Resolva o desafio");
  await expect(page.getByLabel("Nome")).toHaveValue(pessoa.nome);
  await expect(page.getByLabel("E-mail")).toHaveValue(pessoa.email);
  await expect(page.getByLabel("Senha", { exact: true })).toHaveValue(pessoa.senha);
  await page.getByLabel("Quanto é cinco mais três?").fill("8");
  await criar(page);
  await expect.poll(() => pedidos).toBe(2);
  expect(enviado).toMatchObject({ desafio: { token: "prova-sintetica", resposta: "8" } });
});

for (const caso of [
  {
    tipo: "Leitura",
    campo: "Título do livro",
    texto: "Livro sintético de estreia",
    destino: "Biblioteca",
  },
  {
    tipo: "Conta",
    campo: "Nome da conta",
    texto: "Conta sintética de estreia",
    destino: "Finanças",
  },
  { tipo: "Nota", campo: "Título da nota", texto: "Nota sintética de estreia", destino: "Notas" },
  {
    tipo: "Hábito",
    campo: "Nome do hábito",
    texto: "Hábito sintético de estreia",
    destino: "Hábitos",
  },
] as const) {
  for (const chegou of [true, false]) {
    test(`primeiro acesso cria ${caso.tipo} sem duplicar quando o envio ${chegou ? "chegou" : "não chegou"}`, async ({
      page,
    }) => {
      // Quem cadastra pela tela só diz qual é a conta nos pedidos que a página faz.
      let conta = "";
      page.on("request", (pedido) => {
        conta ||= pedido.headers()["x-app-account"] ?? "";
      });
      const pessoa = await cadastrar(page);
      const enviados = envios(page);
      let vencimento = "";
      if (caso.tipo === "Conta") {
        await expect.poll(() => conta).not.toBe("");
        const hoje = await lerDiaDoServico(page, conta);
        vencimento = `${hoje.slice(0, 7)}-01`;
      }
      const preencherRegistro = async () => {
        await page.getByRole("button", { name: caso.tipo, exact: true }).click();
        await page.getByLabel(caso.campo, { exact: true }).fill(caso.texto);
        if (caso.tipo === "Conta") {
          await page.getByLabel("Valor", { exact: true }).fill("25,00");
          await page.getByLabel("Vencimento", { exact: true }).fill(vencimento);
        }
        await expect(previa(page)).toContainText(caso.texto);
      };
      await preencherRegistro();
      await page.route(
        COMANDOS,
        async (rota) => {
          if (chegou) await rota.fetch();
          await rota.abort("connectionfailed");
        },
        { times: 1 },
      );
      await salvar(page);
      await expect(page.locator(".primeiro-registro").getByRole("alert")).toBeVisible();
      const armazem = await page.evaluate(() => JSON.stringify(sessionStorage));
      expect(armazem).not.toContain(caso.texto);
      expect(armazem).not.toContain(pessoa.email);
      await page.reload();
      await preencherRegistro();
      await salvar(page);
      await expect(page).toHaveURL(ENDERECOS.painel);
      expect(enviados).toHaveLength(2);
      expect(enviados[1]?.entity_id).toBe(enviados[0]?.entity_id);
      expect(enviados[1]?.operation_id).toBe(enviados[0]?.operation_id);
      await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
      await page
        .locator("#menu-destinos")
        .getByRole("link", { name: caso.destino, exact: true })
        .click();
      await expect(page.getByText(caso.texto, { exact: true }).first()).toBeVisible();
    });
  }
}

test("trocar o tipo preserva cada texto e a prévia acompanha a escolha", async ({ page }) => {
  await cadastrar(page);
  await titulo(page).fill("Tarefa sintética");
  await page.getByRole("button", { name: "Nota", exact: true }).click();
  await page.getByLabel("Título da nota").fill("Nota sintética");
  await expect(previa(page)).toContainText("Nota sintética");
  await page.getByRole("button", { name: "Tarefa", exact: true }).click();
  await expect(titulo(page)).toHaveValue("Tarefa sintética");
  await expect(previa(page)).toContainText("Tarefa sintética");
  await page.getByRole("button", { name: "Nota", exact: true }).click();
  await expect(page.getByLabel("Título da nota")).toHaveValue("Nota sintética");
});

test("seletores estreitos ficam em uma linha e acompanham o teclado", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await cadastrar(page);
  const grupo = page.getByRole("group", { name: "Tipo de registro" });
  const nomes = ["Tarefa", "Leitura", "Conta", "Nota", "Hábito"] as const;
  const primeiro = grupo.getByRole("button", { name: nomes[0], exact: true });
  await primeiro.focus();
  for (const [indice, nome] of nomes.entries()) {
    const botao = grupo.getByRole("button", { name: nome, exact: true });
    if (indice > 0) await page.keyboard.press("Tab");
    await expect(botao).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(botao).toHaveAttribute("aria-pressed", "true");
    const dimensoes = await grupo.evaluate((faixa) => {
      const area = faixa.getBoundingClientRect();
      const botoes = Array.from(faixa.querySelectorAll("button"), (item) => {
        const caixa = item.getBoundingClientRect();
        return { x: caixa.x, y: caixa.y, width: caixa.width, height: caixa.height };
      });
      return { esquerda: area.left, direita: area.right, botoes };
    });
    const caixa = dimensoes.botoes[indice];
    const primeiroDaLinha = dimensoes.botoes[0];
    if (!caixa || !primeiroDaLinha) throw new Error("Seletor sem dimensões.");
    expect(caixa.y).toBe(primeiroDaLinha.y);
    expect(caixa.height).toBeGreaterThanOrEqual(44);
    expect(caixa.width).toBeGreaterThanOrEqual(44);
    expect(caixa.x).toBeGreaterThanOrEqual(dimensoes.esquerda);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(dimensoes.direita);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setViewportSize({ width: 320, height: 844 });
  const escolhido = grupo.getByRole("button", { name: "Hábito", exact: true });
  await expect
    .poll(async () => {
      const caixa = await escolhido.boundingBox();
      const faixa = await grupo.boundingBox();
      return Boolean(
        caixa && faixa && caixa.x >= faixa.x && caixa.x + caixa.width <= faixa.x + faixa.width,
      );
    })
    .toBe(true);
});

test("sem resposta, o primeiro registro mantém o texto e permite fazer depois", async ({
  page,
}) => {
  await cadastrar(page);
  await page.getByRole("button", { name: "Leitura", exact: true }).click();
  await page.getByLabel("Título do livro").fill("Leitura sintética sem rede");
  await page.route(COMANDOS, (rota) => rota.abort("internetdisconnected"), { times: 1 });
  await salvar(page);
  await expect(page.locator(".primeiro-registro").getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Título do livro")).toHaveValue("Leitura sintética sem rede");
  await page.getByRole("button", { name: "Hábito", exact: true }).click();
  await page.getByLabel("Nome do hábito").fill("Hábito sintético sem rede");
  await page.getByRole("button", { name: "Leitura", exact: true }).click();
  await expect(page.getByLabel("Título do livro")).toHaveValue("Leitura sintética sem rede");
  await expect(page.getByRole("button", { name: "Fazer depois" })).toBeVisible();
});

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 1440]) {
    test(`primeiro acesso completo é utilizável a ${largura}px no tema ${tema}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
      await cadastrar(page);
      for (const nome of ["Tarefa", "Leitura", "Conta", "Nota", "Hábito"]) {
        await page.getByRole("button", { name: nome, exact: true }).click();
        await expect(page.getByRole("button", { name: "Fazer depois" })).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await capturarParaAprovacao(
        page,
        {
          ticket: "PRIMEIRO-ACESSO-COMPLETO",
          titulo: "Primeiro acesso completo",
          tela: "primeiro-acesso",
          estado: "habito",
          tema: tema === "dark" ? "grafite" : "claro",
          largura,
        },
        { fullPage: true },
      );
    });
  }
}

test("sem rede, corrigir o primeiro registro salva só o texto novo", async ({ page }) => {
  await cadastrar(page);
  await page.getByRole("button", { name: "Nota", exact: true }).click();
  const campo = page.getByLabel("Título da nota");
  await campo.fill("Nota sintética antiga");
  await page.route(COMANDOS, (rota) => rota.abort("internetdisconnected"), { times: 1 });
  await salvar(page);
  await expect(page.locator(".primeiro-registro").getByRole("alert")).toBeVisible();
  await campo.fill("Nota sintética corrigida");
  await salvar(page);
  await expect(page).toHaveURL(ENDERECOS.painel);
  await page.goto("/notas");
  await expect(page.getByText("Nota sintética corrigida", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Nota sintética antiga", { exact: true })).toHaveCount(0);
});

for (const outraAba of [false, true]) {
  test(`envio anterior que chegou avisa sobre texto diferente ${outraAba ? "na aba copiada" : "após recarregar"}`, async ({
    page,
    context,
  }) => {
    await cadastrar(page);
    await page.getByRole("button", { name: "Nota", exact: true }).click();
    await page.getByLabel("Título da nota").fill("Nota sintética original");
    await page.route(
      COMANDOS,
      async (rota) => {
        const resposta = await rota.fetch();
        await resposta.body();
        await rota.abort("connectionfailed");
      },
      { times: 1 },
    );
    await salvar(page);
    await expect(page.locator(".primeiro-registro").getByRole("alert")).toBeVisible();
    let atual = page;
    if (outraAba) {
      const guardado = await page.evaluate(() =>
        sessionStorage.getItem("primeiro-acesso.envio.nota"),
      );
      expect(guardado).toBeTruthy();
      atual = await context.newPage();
      await atual.goto("/primeiro-acesso");
      await atual.evaluate(
        (valor) => sessionStorage.setItem("primeiro-acesso.envio.nota", valor as string),
        guardado,
      );
    } else {
      await page.reload();
    }
    await atual.getByRole("button", { name: "Nota", exact: true }).click();
    await atual.getByLabel("Título da nota").fill("Nota sintética diferente");
    await salvar(atual);
    await expect(atual.locator(".primeiro-registro").getByRole("alert")).toContainText(
      "O envio anterior já tinha chegado, com outro texto.",
    );
    await salvar(atual);
    await expect(atual).toHaveURL(ENDERECOS.painel);
    await atual.goto("/notas");
    await expect(atual.getByText("Nota sintética original", { exact: true })).toHaveCount(1);
    await expect(atual.getByText("Nota sintética diferente", { exact: true })).toHaveCount(1);
  });
}

for (const primeiro of ["Tarefa", "Nota"] as const) {
  test(`salvar ${primeiro} preserva o texto do outro tipo`, async ({ page }) => {
    await cadastrar(page);
    await titulo(page).fill("Tarefa sintética preservada");
    await page.getByRole("button", { name: "Nota", exact: true }).click();
    await page.getByLabel("Título da nota").fill("Nota sintética preservada");
    if (primeiro === "Tarefa")
      await page.getByRole("button", { name: "Tarefa", exact: true }).click();
    await salvar(page);
    await expect(
      page.getByRole("status").filter({ hasText: "Salvo. Os outros textos continuam aqui" }),
    ).toBeVisible();
    await expect(
      primeiro === "Tarefa" ? titulo(page) : page.getByLabel("Título da nota"),
    ).toHaveValue("");
    await page
      .getByRole("button", { name: primeiro === "Tarefa" ? "Nota" : "Tarefa", exact: true })
      .click();
    await expect(
      primeiro === "Tarefa" ? page.getByLabel("Título da nota") : titulo(page),
    ).toHaveValue(
      primeiro === "Tarefa" ? "Nota sintética preservada" : "Tarefa sintética preservada",
    );
    await salvar(page);
    await expect(page).toHaveURL(ENDERECOS.painel);
  });
}

test("primeiro registro salva mesmo com identificador ilegível", async ({ page }) => {
  await cadastrar(page);
  await page.evaluate(() => sessionStorage.setItem("primeiro-acesso.envio.nota", "{inválido"));
  await page.getByRole("button", { name: "Nota", exact: true }).click();
  await page.getByLabel("Título da nota").fill("Nota sintética com armazenamento inválido");
  await salvar(page);
  await expect(page).toHaveURL(ENDERECOS.painel);
});

test("fazer depois esquece os identificadores dos primeiros envios", async ({ page }) => {
  await cadastrar(page);
  await page.evaluate(() => sessionStorage.setItem("primeiro-acesso.envio.nota", "pendente"));
  await page.getByRole("button", { name: "Fazer depois" }).click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  expect(
    await page.evaluate(() => sessionStorage.getItem("primeiro-acesso.envio.nota")),
  ).toBeNull();
});

test("primeiro registro salva com armazenamento de sessão bloqueado", async ({ page }) => {
  await cadastrar(page);
  await page.evaluate(() => {
    const bloquear = () => {
      throw new DOMException("Bloqueado", "SecurityError");
    };
    Object.defineProperty(window, "sessionStorage", { configurable: true, get: bloquear });
  });
  await page.getByRole("button", { name: "Nota", exact: true }).click();
  await page.getByLabel("Título da nota").fill("Nota sintética sem armazenamento");
  await salvar(page);
  await expect(page).toHaveURL(ENDERECOS.painel);
});

for (const caso of [
  { tipo: "Tarefa", campo: "Título da tarefa" },
  { tipo: "Leitura", campo: "Título do livro" },
  { tipo: "Conta", campo: "Nome da conta" },
  { tipo: "Nota", campo: "Título da nota" },
  { tipo: "Hábito", campo: "Nome do hábito" },
] as const) {
  test(`${caso.tipo} oferece o link quando há novo aceite`, async ({ page }) => {
    await cadastrar(page);
    await page.getByRole("button", { name: caso.tipo, exact: true }).click();
    await page.getByLabel(caso.campo, { exact: true }).fill("Registro sintético para aceite");
    if (caso.tipo === "Conta") {
      await page.getByLabel("Valor", { exact: true }).fill("25,00");
      await page.getByLabel("Vencimento", { exact: true }).fill("2027-03-20");
    }
    await page.route(
      COMANDOS,
      (rota) =>
        rota.fulfill({
          status: 403,
          json: {
            error: { code: "aceite_pendente", message: "Leia e aceite os textos para continuar." },
          },
        }),
      { times: 1 },
    );
    await salvar(page);
    const link = page.getByRole("link", { name: "Ler e aceitar os textos" });
    await expect(link).toHaveAttribute("href", "/aceite");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(page.getByLabel(caso.campo, { exact: true })).toHaveValue(
      "Registro sintético para aceite",
    );
  });
}
