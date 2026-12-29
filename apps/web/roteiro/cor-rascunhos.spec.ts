import type { BrowserContext, Locator, Page } from "@playwright/test";
import { type Acesso, criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O rascunho protegido é web.");
test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
const janela = (page: Page, nome: string) => page.getByRole("dialog", { name: nome });
const PROTEGIDO = "Rascunho protegido neste navegador.";
async function autorizar(page: Page) {
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
}
async function pessoaComEscolha(page: Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await autorizar(page);
  return pessoa;
}
async function novaTarefa(page: Page, titulo?: string) {
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const nova = janela(page, "Nova tarefa");
  if (titulo) await nova.getByLabel("O que você precisa fazer?").fill(titulo);
  return nova;
}
async function rascunhoDeNovaTarefa(page: Page, pessoa: Acesso) {
  return page.evaluate(async (conta) => {
    const guardado = localStorage.getItem("rascunhos");
    if (!guardado) return null;
    const resposta = await fetch("/api/v1/rascunhos/chave", {
      method: "POST",
      headers: { "x-app-account": conta },
    });
    if (!resposta.ok) return "aguardando";
    const { data } = await resposta.json();
    if (!data.chave) return "aguardando";
    const bytes = (texto: string) => Uint8Array.from(atob(texto), (letra) => letra.charCodeAt(0));
    try {
      const chave = await crypto.subtle.importKey("raw", bytes(data.chave), "AES-GCM", false, [
        "decrypt",
      ]);
      const envelope = JSON.parse(guardado);
      const plano = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes(envelope.iv) },
        chave,
        bytes(envelope.dados),
      );
      const entradas = JSON.parse(new TextDecoder().decode(plano));
      return (
        entradas.find((entrada: { tela: string }) => entrada.tela === "nova-tarefa")?.rascunho ??
        null
      );
    } catch {
      return "aguardando";
    }
  }, pessoa.titular);
}
async function vencerEEntrar(page: Page, context: BrowserContext, pessoa: Acesso) {
  await page.waitForLoadState("networkidle");
  await context.clearCookies({ name: /session/ });
  const outra = await context.newPage();
  await entrar(outra, pessoa);
  await page.bringToFront();
  await page.evaluate(() => {
    for (const estado of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  });
}

test("S1 sem rascunho guardado, descartar fecha após falha da escolha", async ({
  page,
  context,
}) => {
  await entrar(page, await criarConta());
  await page.goto("/tarefas");
  const nova = await novaTarefa(page, "Tarefa sintética");
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  await page.getByRole("button", { name: "Tarefa sintética", exact: true }).click();
  const folha = janela(page, "Detalhes da tarefa");
  await folha.getByLabel("Título", { exact: true }).fill("Tarefa sintética mudada");
  await context.setOffline(true);
  await folha.getByRole("button", { name: "Este navegador é meu" }).click();
  await expect(folha.getByRole("alert")).toContainText("Não foi possível");
  await context.setOffline(false);
  await folha.getByRole("button", { name: "Cancelar", exact: true }).click();
  await folha.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(folha).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("rascunhos"))).toBeNull();
});

test("S2 entrada em outra aba mantém proteção e não oferece tarefa salva", async ({
  page,
  context,
}) => {
  const pessoa = await pessoaComEscolha(page);
  await page.goto("/tarefas");
  const nova = await novaTarefa(page, "Tarefa da sessão vencida");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  const regravacao = page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        let aguardou = false;
        const observar = new MutationObserver(() => {
          const conteudo = document.querySelector("dialog[open]")?.textContent ?? "";
          if (conteudo.includes("O texto depende desta aba")) aguardou = true;
          if (aguardou && conteudo.includes("Rascunho protegido neste navegador.")) {
            observar.disconnect();
            clearTimeout(timer);
            resolve();
          }
        });
        const timer = setTimeout(() => {
          observar.disconnect();
          reject(new Error("A aba não renovou a proteção."));
        }, 8000);
        observar.observe(document.body, { childList: true, subtree: true, characterData: true });
      }),
  );
  const renovacao = page.waitForResponse(
    (resposta) => resposta.url().endsWith("/api/v1/rascunhos/chave") && resposta.ok(),
  );
  await vencerEEntrar(page, context, pessoa);
  await renovacao;
  await regravacao;
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  const salva = janela(page, "Tarefa salva");
  await expect(salva).toBeVisible();
  await expect(salva.getByRole("alert")).toHaveCount(0);
  await salva.getByRole("button", { name: "Voltar às tarefas" }).click();
  await expect.poll(() => rascunhoDeNovaTarefa(page, pessoa)).toBeNull();
  await page.reload();
  await expect((await novaTarefa(page)).getByText("Há um rascunho para retomar.")).toHaveCount(0);
});

test("S3 salvar outra coisa preserva oferta ignorada", async ({ page, context }) => {
  await pessoaComEscolha(page);
  for (const [tela, botao, nome, campo, salvar] of [
    ["/tarefas", "Adicionar tarefa", "Nova tarefa", "O que você precisa fazer?", "Salvar tarefa"],
    ["/", "Capturar", "Capturar", "O que você quer guardar?", "Salvar"],
  ] as const) {
    const abrir = async (aba: Page): Promise<Locator> => {
      await aba.goto(tela);
      await aba.getByRole("button", { name: botao }).first().click();
      return janela(aba, nome);
    };
    const primeira = await context.newPage();
    const antiga = await abrir(primeira);
    await antiga.getByLabel(campo).fill("Texto antigo que ainda quero");
    await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
    await primeira.close({ runBeforeUnload: false });
    const segunda = await context.newPage();
    const nova = await abrir(segunda);
    await expect(nova.getByText("Há um rascunho para retomar.")).toBeVisible();
    await nova.getByLabel(campo).fill("Comprar pão sintético");
    await nova.getByRole("button", { name: salvar, exact: true }).click();
    await segunda.close({ runBeforeUnload: false });
    const terceira = await context.newPage();
    const reaberta = await abrir(terceira);
    await expect(reaberta.getByText("Há um rascunho para retomar.")).toBeVisible();
    await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(reaberta.getByLabel(campo)).toHaveValue("Texto antigo que ainda quero");
    await terceira.close({ runBeforeUnload: false });
  }
});

test("S4 confirmar tarefa após resposta perdida remove só seu rascunho", async ({ page }) => {
  const pessoa = await pessoaComEscolha(page);
  await page.goto("/");
  const nova = await novaTarefa(page, "Tarefa com resposta perdida");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await page.route(
    "**/api/v1/comandos",
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(nova.getByRole("alert")).toBeVisible();
  page.on("dialog", (aviso) => void aviso.accept());
  await page.reload();
  const salva = janela(page, "Tarefa salva");
  await expect(salva).toBeVisible();
  await salva.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect.poll(() => rascunhoDeNovaTarefa(page, pessoa)).toBeNull();
  await expect((await novaTarefa(page)).getByText("Há um rascunho para retomar.")).toHaveCount(0);
});

test("S5 um dia de evento repetido não oferece rascunho de outro dia", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  const serie = (aba: Page) => aba.getByRole("button", { name: /^Série sintética/ });
  await page.goto("/agenda");
  await page
    .getByRole("button", { name: /Criar evento às 08:00/ })
    .first()
    .click();
  const nova = janela(page, "Novo evento");
  await nova.getByLabel("Título", { exact: true }).fill("Série sintética");
  await nova.getByRole("button", { name: "Mais opções" }).click();
  await nova.getByLabel("Repetição", { exact: true }).selectOption("daily");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova).toBeHidden();
  await serie(page).first().click();
  const primeira = janela(page, "Editar evento");
  const primeiroDia = await primeira.getByLabel("Data", { exact: true }).inputValue();
  await primeira.getByLabel("Local (opcional)").fill("Só no primeiro dia");
  await expect(primeira.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const outra = await context.newPage();
  await outra.goto("/agenda");
  await serie(outra).nth(3).click();
  const quarta = janela(outra, "Editar evento");
  expect(await quarta.getByLabel("Data", { exact: true }).inputValue()).not.toBe(primeiroDia);
  await expect(quarta.getByText("Há um rascunho para retomar.")).toHaveCount(0);
});

test("S6 comparação do compromisso mostra todos os campos mudados", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const pessoa = await pessoaComEscolha(page);
  const evento = (aba: Page) => aba.getByRole("button", { name: /^Evento sintético/ }).first();
  await page.goto("/agenda");
  await page
    .getByRole("button", { name: /Criar evento às 08:00/ })
    .first()
    .click();
  const nova = janela(page, "Novo evento");
  await nova.getByLabel("Título", { exact: true }).fill("Evento sintético");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova).toBeHidden();
  await evento(page).click();
  const edicao = janela(page, "Editar evento");
  await edicao.getByLabel("Local (opcional)").fill("Sala do rascunho");
  await expect(edicao.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const fora = await browser.newContext({
    ...(baseURL && { baseURL }),
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });
  const longe = await fora.newPage();
  await entrar(longe, pessoa);
  await longe.goto("/agenda");
  await evento(longe).click();
  const externa = janela(longe, "Editar evento");
  await externa.getByLabel("Categoria", { exact: true }).selectOption("study");
  await externa.getByLabel("Duração", { exact: true }).selectOption("90");
  await externa.getByLabel("Repetição", { exact: true }).selectOption("daily");
  await externa.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(externa).toBeHidden();
  await fora.close();
  const volta = await context.newPage();
  await volta.goto("/agenda");
  await evento(volta).click();
  const folha = janela(volta, "Editar evento");
  await folha.getByRole("button", { name: "Continuar", exact: true }).click();
  const comparacao = folha.getByRole("region", { name: "Comparar compromisso" });
  await expect(comparacao).toContainText("Categoria");
  await expect(comparacao).toContainText("Estudos");
  await expect(comparacao).toContainText("Duração");
  await expect(comparacao).toContainText("90");
  await expect(comparacao).toContainText("Repetição");
  await expect(comparacao).toContainText("Todo dia");
  await expect(comparacao).not.toContainText("daily");
});

test("S7 falha temporária da chave não impede troca de senha", async ({ page }) => {
  const pessoa = await pessoaComEscolha(page);
  let falhar = true;
  await page.route("**/api/v1/rascunhos/chave", (rota) =>
    falhar && rota.request().postData() ? rota.fulfill({ status: 503 }) : rota.continue(),
  );
  const primeiraFalha = page.waitForResponse(
    (resposta) => resposta.url().endsWith("/api/v1/rascunhos/chave") && resposta.status() === 503,
  );
  await page.goto("/ajustes/perfil");
  await primeiraFalha;
  falhar = false;
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill("nova senha sintética de proteção");
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(page.getByText("Senha trocada.", { exact: false })).toBeVisible();
});

test("S7 sem acesso à chave, a pessoa pode trocar a senha sabendo do risco", async ({ page }) => {
  const pessoa = await pessoaComEscolha(page);
  await page.route("**/api/v1/rascunhos/chave", (rota) => rota.fulfill({ status: 503 }));
  await page.goto("/ajustes/perfil");
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill("nova senha sintética de proteção");
  await page.getByRole("button", { name: "Trocar a senha", exact: true }).click();
  await expect(page.getByText(/rascunhos podem se perder/i)).toBeVisible();
  await page.getByRole("button", { name: "Trocar mesmo assim" }).click();
  await expect(page.getByText(/Senha trocada/).first()).toBeVisible();
});

test("S3 compromisso salvo sem retomar não apaga a oferta anterior", async ({ page, context }) => {
  await pessoaComEscolha(page);
  await page.goto("/agenda");
  await page.getByRole("button", { name: "Novo evento" }).click();
  const primeira = janela(page, "Novo evento");
  await primeira.getByLabel("Título", { exact: true }).fill("Compromisso antigo sintético");
  await primeira.getByRole("button", { name: "Mais opções" }).click();
  // O aviso do Título ainda pode estar na tela logo depois de escrever o Local: espera a gravação
  // do Título e, depois do Local, uma gravação nova.
  await expect(primeira.getByText(PROTEGIDO)).toBeVisible();
  const soComTitulo = await page.evaluate(() => localStorage.getItem("rascunhos"));
  expect(soComTitulo).not.toBeNull();
  await primeira.getByLabel("Local (opcional)").fill("Sala guardada");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("rascunhos")))
    .not.toBe(soComTitulo);
  await expect(primeira.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const segunda = await context.newPage();
  await segunda.goto("/agenda");
  await segunda.getByRole("button", { name: "Novo evento" }).click();
  const nova = janela(segunda, "Novo evento");
  await expect(nova.getByText("Há um rascunho para retomar.")).toBeVisible();
  await nova.getByLabel("Título", { exact: true }).fill("Outro compromisso sintético");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova).toBeHidden();
  await segunda.getByRole("button", { name: "Novo evento" }).click();
  const reaberta = janela(segunda, "Novo evento");
  await expect(reaberta.getByText("Há um rascunho para retomar.")).toBeVisible();
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(reaberta.getByLabel("Título", { exact: true })).toHaveValue(
    "Compromisso antigo sintético",
  );
  await expect(reaberta.getByRole("button", { name: "Mais opções" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(reaberta.getByLabel("Local (opcional)")).toHaveValue("Sala guardada");
});

test("nova edição continua protegida quando a folha permanece aberta após salvar", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  await page.goto("/tarefas");
  const nova = await novaTarefa(page, "Tarefa para duas edições");
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  await page.getByRole("button", { name: "Tarefa para duas edições", exact: true }).click();
  const folha = janela(page, "Detalhes da tarefa");
  await folha.getByLabel("Título", { exact: true }).fill("Primeira edição sintética");
  await expect(folha.getByText(PROTEGIDO)).toBeVisible();
  let liberar = () => {};
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  await page.route(
    "**/api/v1/comandos",
    async (rota) => {
      await espera;
      await rota.continue();
    },
    { times: 1 },
  );
  const pedido = page.waitForRequest("**/api/v1/comandos");
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/v1/comandos"));
  await folha.getByRole("button", { name: "Salvar", exact: true }).click();
  await pedido;
  await page.evaluate(() =>
    document.querySelector("[data-com-conta]")?.setAttribute("data-sessao-por-conferir", ""),
  );
  liberar();
  await resposta;
  // Coberta, a tela fica invisível e a busca por papel não acha a folha.
  const coberta = page.locator("dialog.tarefa-lateral");
  await expect
    .poll(() => coberta.evaluate((el) => el.querySelector('button[aria-busy="true"]') === null))
    .toBe(true);
  await page.evaluate(() =>
    document.querySelector("[data-com-conta]")?.removeAttribute("data-sessao-por-conferir"),
  );
  await expect(folha).toBeVisible();
  await folha.getByLabel("Título", { exact: true }).fill("Segunda edição sintética");
  await expect(folha.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const outra = await context.newPage();
  await outra.goto("/tarefas");
  await outra.getByRole("button", { name: "Primeira edição sintética", exact: true }).click();
  const reaberta = janela(outra, "Detalhes da tarefa");
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(reaberta.getByLabel("Título", { exact: true })).toHaveValue(
    "Segunda edição sintética",
  );
});

test("falha ao apagar avisa sem prender o fechamento", async ({ page }) => {
  await pessoaComEscolha(page);
  await page.goto("/tarefas");
  const nova = await novaTarefa(page, "Tarefa sintética para descartar");
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  await page.getByRole("button", { name: "Tarefa sintética para descartar", exact: true }).click();
  const folha = janela(page, "Detalhes da tarefa");
  await folha.getByLabel("Título", { exact: true }).fill("Alteração sintética que será descartada");
  await expect(folha.getByText(PROTEGIDO)).toBeVisible();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (chave, valor) {
      if (chave === "rascunhos")
        throw new DOMException("Armazenamento sintético indisponível", "QuotaExceededError");
      return original.call(this, chave, valor);
    };
  });
  await folha.getByRole("button", { name: "Cancelar", exact: true }).click();
  await folha.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(folha).toBeHidden();
  await expect(
    page.getByText("Não foi possível apagar um rascunho deste navegador."),
  ).toBeVisible();
});

test("chave indisponível volta a proteger quando a rede retorna", async ({ page }) => {
  await pessoaComEscolha(page);
  await page.route("**/api/v1/rascunhos/chave", (rota) =>
    rota.request().postData() ? rota.fulfill({ status: 503 }) : rota.continue(),
  );
  const indisponivel = page.waitForResponse(
    (resposta) => resposta.url().endsWith("/api/v1/rascunhos/chave") && resposta.status() === 503,
  );
  await page.goto("/ajustes/perfil");
  await indisponivel;
  await page.unroute("**/api/v1/rascunhos/chave");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByLabel("Este navegador é meu")).toBeChecked();
});

test("a chave que falha é pedida de novo sozinha, e o rascunho aparece sem recarregar", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  await page.goto("/");
  const nova = await novaTarefa(page, "Tarefa sintética à espera da chave");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });

  const volta = await context.newPage();
  let falhar = true;
  let falhas = 0;
  await volta.route("**/api/v1/rascunhos/chave", (rota) => {
    if (!falhar) return rota.continue();
    falhas++;
    return rota.fulfill({ status: 503 });
  });
  await volta.goto("/");
  const reaberta = await novaTarefa(volta);
  // Ao abrir, dois pedem a chave: a limpeza da entrada e a tela. Os dois falham.
  await expect.poll(() => falhas).toBe(2);
  await expect(reaberta.getByText("O texto depende desta aba aberta.")).toBeVisible();
  falhar = false;
  // Nada é recarregado nem ocultado: a tentativa seguinte sai sozinha.
  await expect(reaberta.getByText("Há um rascunho para retomar.")).toBeVisible({
    timeout: 15_000,
  });
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(reaberta.getByLabel("O que você precisa fazer?")).toHaveValue(
    "Tarefa sintética à espera da chave",
  );
});

test("confirmação antiga não apaga rascunho com mesmo título e prazo diferente", async ({
  page,
}) => {
  await pessoaComEscolha(page);
  await page.goto("/");
  const nova = await novaTarefa(page, "Tarefa sintética com prazo");
  await nova.getByLabel("Prazo").selectOption("hoje");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await page.route(
    "**/api/v1/comandos",
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(nova.getByRole("alert")).toBeVisible();
  await nova.getByLabel("Prazo").selectOption("amanha");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  page.on("dialog", (aviso) => void aviso.accept());
  await page.reload();
  const salva = janela(page, "Tarefa salva");
  await expect(salva).toBeVisible();
  await salva.getByRole("button", { name: "Voltar ao painel" }).click();
  const reaberta = await novaTarefa(page);
  await expect(reaberta.getByText("Há um rascunho para retomar.")).toBeVisible();
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(reaberta.getByLabel("Prazo")).toHaveValue("amanha");
});

test("trocar senha após entrar em outra aba conserva o texto aberto", async ({ page, context }) => {
  const pessoa = await pessoaComEscolha(page);
  const rascunho = await context.newPage();
  await rascunho.goto("/tarefas");
  const nova = await novaTarefa(rascunho, "Texto sintético antes da troca de senha");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await rascunho.waitForLoadState("networkidle");
  await page.waitForLoadState("networkidle");
  await context.clearCookies({ name: /session/ });
  const entrada = await context.newPage();
  await entrar(entrada, pessoa);
  await page.goto("/ajustes/perfil");
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill("nova senha sintética de proteção");
  await page.getByRole("button", { name: "Trocar a senha", exact: true }).click();
  await expect(page.getByText("Senha trocada.", { exact: false })).toBeVisible();
  await expect
    .poll(() => rascunhoDeNovaTarefa(page, pessoa))
    .toMatchObject({ titulo: "Texto sintético antes da troca de senha" });
  await rascunho.close({ runBeforeUnload: false });
  const retorno = await context.newPage();
  await retorno.goto("/tarefas");
  const reaberta = await novaTarefa(retorno);
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(reaberta.getByLabel("O que você precisa fazer?")).toHaveValue(
    "Texto sintético antes da troca de senha",
  );
});

test("comparação informa quando o compromisso virou dia inteiro", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const pessoa = await pessoaComEscolha(page);
  const evento = (aba: Page) =>
    aba.getByRole("button", { name: /^Evento de dia inteiro sintético/ }).first();
  await page.goto("/agenda");
  await page
    .getByRole("button", { name: /Criar evento às 08:00/ })
    .first()
    .click();
  const nova = janela(page, "Novo evento");
  await nova.getByLabel("Título", { exact: true }).fill("Evento de dia inteiro sintético");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova).toBeHidden();
  await evento(page).click();
  const edicao = janela(page, "Editar evento");
  await edicao.getByLabel("Local (opcional)").fill("Local do rascunho");
  await expect(edicao.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const fora = await browser.newContext({
    ...(baseURL && { baseURL }),
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });
  const longe = await fora.newPage();
  await entrar(longe, pessoa);
  await longe.goto("/agenda");
  await evento(longe).click();
  const externa = janela(longe, "Editar evento");
  await externa.getByLabel("Dia inteiro", { exact: true }).check();
  await externa.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(externa).toBeHidden();
  await fora.close();
  const volta = await context.newPage();
  await volta.goto("/agenda");
  await evento(volta).click();
  const folha = janela(volta, "Editar evento");
  await folha.getByRole("button", { name: "Continuar", exact: true }).click();
  const comparacao = folha.getByRole("region", { name: "Comparar compromisso" });
  await expect(comparacao).toContainText("Dia inteiro");
  await expect(comparacao).toContainText("Sim");
  await expect(comparacao).toContainText("Não");
});
