import { expect, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";

// Um pedido interceptado ainda no ar quando o teste acaba não pode derrubá-lo.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("autoriza só no primeiro uso e isola uma mensagem hostil sem rede", async ({ page }) => {
  const pedidos: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().includes("rastreador.invalid")) pedidos.push(pedido.url());
  });
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  await page.getByRole("button", { name: /Google · Conta 1/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  await detalhe.getByRole("button", { name: "Autorizar Gmail nesta conta" }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByLabel("Texto", { exact: true }).fill("Mensagem hostil");
  const pedido = page.waitForRequest(
    (r) =>
      r.url().includes("/api/v1/consultas/pesquisarGmail") &&
      (r.postData() ?? "").includes("Mensagem hostil"),
  );
  await page.getByRole("button", { name: "Pesquisar", exact: true }).click();
  expect((await pedido).method()).toBe("POST");
  await page.getByRole("button", { name: "Mensagem hostil sintética" }).click();
  const mensagem = page.getByRole("region", { name: "Mensagem" });
  await expect(mensagem.locator("pre")).toContainText("Texto sintético");
  for (const elemento of ["iframe", "script", "img", "svg", "form", "base"])
    await expect(mensagem.locator(elemento)).toHaveCount(0);
  expect(pedidos).toEqual([]);
});

test("rascunho, autorização separada e revisão antes do envio sintético", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
  await page.getByLabel("Para, separados por vírgula").fill("destino@exemplo.invalid");
  await page.getByLabel("Assunto").fill("Assunto sintético");
  await page.getByLabel("Mensagem", { exact: true }).fill("Texto confirmado");
  await page.getByRole("button", { name: "Salvar e autorizar envio" }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
  await page.getByRole("button", { name: "Assunto sintético" }).click();
  await page.getByRole("button", { name: "Revisar envio" }).click();
  await expect(page.getByText("Texto confirmado", { exact: true })).toBeVisible();
  await expect(page.getByText("Para: destino@exemplo.invalid")).toBeVisible();
  await page.getByRole("button", { name: "Confirmar envio" }).click();
  await expect(page.getByText("Envio confirmado pelo serviço.")).toBeVisible();
});

test("não oferece a pesquisa quando a leitura está desligada", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.route("**/api/v1/consultas/pesquisarGmail", (rota) =>
    rota.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { disponivel: false, resultados: [] } }),
    }),
  );
  const verificacao = page.waitForResponse((resposta) =>
    resposta.url().includes("/api/v1/consultas/pesquisarGmail"),
  );
  await page.goto("/drive");
  await verificacao;
  await expect(page.getByRole("heading", { name: "Drive", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pesquisar no Gmail" })).toHaveCount(0);
});
// Colar no fim de apps/web/roteiro-conexoes/gmail.roteiro.ts (a configuração só lê esse arquivo).
// Não rodada. Hoje as duas devem falhar.
async function abrirEscrita(page: import("@playwright/test").Page) {
  await page.goto("/drive");
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
}

/** Vigia comandos a partir da edição: Escape não pode gravar nem propor envio. */
function acompanharComandos(page: import("@playwright/test").Page) {
  const comandos: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.method() !== "POST" || new URL(pedido.url()).pathname !== "/api/v1/comandos") return;
    const corpo = pedido.postDataJSON() as { command?: unknown };
    comandos.push(typeof corpo.command === "string" ? corpo.command : "comando_desconhecido");
  });
  return comandos;
}

async function conferirNadaGravado(
  page: import("@playwright/test").Page,
  titular: string,
  comandos: string[],
) {
  expect(comandos).toEqual([]);
  const resposta = await page.request.get("/api/v1/consultas/rascunhosGmail", {
    headers: { "x-app-account": titular },
  });
  expect(resposta.status()).toBe(200);
  expect((await resposta.json()).data).toEqual([]);
  expect(comandos).toEqual([]);
}

test("sonda: mensagem enviada deixa de ser rascunho", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await abrirEscrita(page);
  await page.getByLabel("Para, separados por vírgula").fill("destino@exemplo.invalid");
  await page.getByLabel("Assunto").fill("Assunto sintético");
  await page.getByLabel("Mensagem", { exact: true }).fill("Texto confirmado");
  await page.getByRole("button", { name: "Salvar e autorizar envio" }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await abrirEscrita(page);
  await page.getByRole("button", { name: "Assunto sintético" }).click();
  await page.getByRole("button", { name: "Revisar envio" }).click();
  await page.getByRole("button", { name: "Confirmar envio" }).click();
  await expect(page.getByText("Envio confirmado pelo serviço.")).toBeVisible();
  await abrirEscrita(page);
  await expect(page.getByText("Carregando rascunhos…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Assunto sintético" })).toHaveCount(0);
});

test("sonda: Esc não joga fora o texto escrito", async ({ page }) => {
  const pessoa = await comGoogle(page);
  await abrirEscrita(page);
  const janela = page.getByRole("dialog", { name: "Escrever no Gmail" });
  await expect(janela.getByText("Nenhum rascunho salvo.")).toBeVisible();
  const comandos = acompanharComandos(page);
  await janela.getByLabel("Assunto").fill("Assunto que não pode sumir");
  const texto = janela.getByLabel("Mensagem", { exact: true });
  await texto.fill("Texto longo que não pode sumir");
  await texto.focus();
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await expect(texto).toBeHidden();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(texto).toBeVisible();
  await expect(texto).toHaveValue("Texto longo que não pode sumir");
  await expect(texto).toBeFocused();
  await expect(janela.getByLabel("Assunto")).toHaveValue("Assunto que não pode sumir");
  await conferirNadaGravado(page, pessoa.titular, comandos);
});

test("salvar sem resposta repete o mesmo pedido e não duplica o rascunho", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await abrirEscrita(page);
  await page.getByLabel("Assunto").fill("Rascunho sem resposta");
  await page.getByLabel("Mensagem", { exact: true }).fill("Texto sintético");
  const pedidos: string[] = [];
  await page.route("**/api/v1/comandos", async (rota) => {
    const corpo = rota.request().postData() ?? "";
    if (corpo.includes('"command":"criarRascunhoGmail"')) {
      pedidos.push(corpo);
      if (pedidos.length === 1) {
        await rota.fetch();
        await rota.abort();
        return;
      }
    }
    await rota.continue();
  });
  await page.getByRole("button", { name: "Salvar rascunho" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "Não foi possível concluir",
  );
  await page.getByRole("button", { name: "Salvar rascunho" }).click();
  await expect(page.getByRole("button", { name: "Rascunho sem resposta" })).toHaveCount(1);
  expect(pedidos).toHaveLength(2);
  expect(pedidos[1]).toBe(pedidos[0]);
});
// Colar no fim de apps/web/roteiro-conexoes/gmail.roteiro.ts, que já tem abrirEscrita.
// Não rodada. Em junta/mc22-04-b (0d03481fc) as três devem falhar.
async function comGoogle(page: import("@playwright/test").Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  return pessoa;
}

test("sonda: dois Esc seguidos não somem com a janela e o texto", async ({ page }) => {
  const pessoa = await comGoogle(page);
  await abrirEscrita(page);
  const janela = page.getByRole("dialog", { name: "Escrever no Gmail" });
  await expect(janela.getByText("Nenhum rascunho salvo.")).toBeVisible();
  const comandos = acompanharComandos(page);
  const texto = janela.getByLabel("Mensagem", { exact: true });
  await texto.click();
  await page.keyboard.type("Texto que não pode sumir");
  await page.keyboard.press("Escape");
  const pergunta = janela.getByRole("heading", { name: "Descartar alterações?" });
  await expect(pergunta).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pergunta).toBeVisible();
  await expect(texto).toBeHidden();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(texto).toBeVisible();
  await expect(texto).toHaveValue("Texto que não pode sumir");
  await expect(texto).toBeFocused();
  await conferirNadaGravado(page, pessoa.titular, comandos);
});

test("sonda: rascunho que saiu em outra aba deixa salvar o texto como novo", async ({ page }) => {
  await comGoogle(page);
  await abrirEscrita(page);
  await page.getByLabel("Assunto").fill("Aberto em duas abas");
  await page.getByRole("button", { name: "Salvar rascunho" }).click();
  await expect(page.getByRole("button", { name: "Aberto em duas abas" })).toHaveCount(1);
  const outra = await page.context().newPage();
  await abrirEscrita(outra);
  await outra.getByRole("button", { name: "Aberto em duas abas" }).click();
  // Apagar aqui dá a mesma resposta que o envio concluído: o rascunho não existe mais.
  await outra.getByRole("button", { name: "Apagar rascunho" }).click();
  await expect(outra.getByRole("button", { name: "Aberto em duas abas" })).toHaveCount(0);
  await page.getByLabel("Mensagem", { exact: true }).fill("Digitado depois");
  await page.getByRole("button", { name: "Salvar rascunho" }).click();
  await page.getByRole("button", { name: "Salvar como novo" }).click();
  await expect(page.getByRole("button", { name: "Aberto em duas abas" })).toHaveCount(1);
  await expect(page.getByLabel("Mensagem", { exact: true })).toHaveValue("Digitado depois");
});

test("sonda: a janela aberta não some quando a verificação do Gmail responde", async ({ page }) => {
  await comGoogle(page);
  let soltar = () => {};
  const espera = new Promise<void>((resolver) => {
    soltar = resolver;
  });
  await page.route("**/api/v1/consultas/pesquisarGmail**", async (rota) => {
    await espera;
    await rota.continue();
  });
  await page.goto("/drive");
  await expect(page.getByRole("heading", { name: "Drive", exact: true })).toBeVisible();
  const cedo = page.getByRole("button", { name: "Rascunhos do Gmail" });
  // Não oferecer nada antes da resposta também serve.
  if (await cedo.isVisible()) {
    await cedo.click();
    await page.getByLabel("Mensagem", { exact: true }).fill("Escrito cedo");
    const resposta = page.waitForResponse("**/api/v1/consultas/pesquisarGmail**");
    soltar();
    await resposta;
    await page.waitForTimeout(500);
    await expect(page.getByLabel("Mensagem", { exact: true })).toHaveValue("Escrito cedo");
  } else soltar();
});
