/**
 * Retomar um rascunho nunca grava por cima de algo que mudou depois dele (revisão do MC02-08,
 * R1 a R4), a troca de senha que não se sabe se entrou e o que a revisão deixou para depois.
 */
import type { BrowserContext, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O rascunho protegido é web.");
test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

const PROTEGIDO = "Rascunho protegido neste navegador.";
const OFERTA = "Há um rascunho para retomar.";
const JA_NA_AGENDA = "Este evento já está na Agenda.";
const NOVA_SENHA = "nova senha sintética de proteção";
const janela = (page: Page, nome: string) => page.getByRole("dialog", { name: nome });

async function pessoaComEscolha(page: Page) {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  return pessoa;
}

/** O serviço grava e a resposta se perde, uma vez. */
const perderResposta = (page: Page) =>
  page.route(
    "**/api/v1/comandos",
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );

const capturar = async (page: Page) => {
  await page.getByRole("button", { name: "Capturar" }).first().click();
  return janela(page, "Capturar");
};
const itens = (page: Page) => page.locator(".captura-texto");
const aviso = (page: Page) => page.locator(".captura-aviso");

/** Deixa uma captura gravada no serviço e o rascunho dela ainda no navegador. */
async function capturaSemRecibo(page: Page, context: BrowserContext) {
  await page.goto(ENDERECOS.capturas);
  const nova = await capturar(page);
  await nova.getByLabel("O que você quer guardar?").fill("Ideia sintética");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await perderResposta(page);
  await nova.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(nova.getByRole("alert")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const volta = await context.newPage();
  await volta.goto(ENDERECOS.capturas);
  await expect(itens(volta)).toHaveText(["Ideia sintética"]);
  return volta;
}

async function retomarESalvar(page: Page) {
  const reaberta = await capturar(page);
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  await reaberta.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(reaberta).toBeHidden();
}

test("R1 captura editada depois: o rascunho antigo vira outra captura", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  const volta = await capturaSemRecibo(page, context);
  const editada = "Ideia sintética e um trecho longo acrescentado depois";
  await volta.getByRole("button", { name: "Editar" }).click();
  const edicao = janela(volta, "Editar captura");
  await edicao.getByRole("textbox").first().fill(editada);
  await edicao.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(itens(volta)).toHaveText([editada]);
  await retomarESalvar(volta);
  await expect(itens(volta)).toHaveText(["Ideia sintética", editada]);
  // O Desfazer é da captura que nasceu agora.
  await aviso(volta).getByRole("button", { name: "Desfazer" }).click();
  await expect(itens(volta)).toHaveText([editada]);
});

test("R2 captura excluída depois: o rascunho vira outra captura", async ({ page, context }) => {
  await pessoaComEscolha(page);
  const volta = await capturaSemRecibo(page, context);
  await volta.getByRole("button", { name: "Excluir" }).click();
  await expect(itens(volta)).toHaveCount(0);
  await retomarESalvar(volta);
  await expect(itens(volta)).toHaveText(["Ideia sintética"]);
});

test("o Desfazer não exclui a captura que já existia antes da janela", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  const volta = await capturaSemRecibo(page, context);
  await retomarESalvar(volta);
  await expect(aviso(volta)).toContainText("Captura salva.");
  await expect(aviso(volta).getByRole("button", { name: "Desfazer" })).toHaveCount(0);
  await expect(itens(volta)).toHaveText(["Ideia sintética"]);
});

const eventos = (page: Page) => page.getByRole("button", { name: /^Evento sintético/ });
async function novoEvento(page: Page) {
  await page.goto("/agenda");
  await page.getByRole("button", { name: "Novo evento" }).first().click();
  return janela(page, "Novo evento");
}

/** O evento entra no serviço, a resposta se perde e a página é recarregada. */
async function eventoSemRecibo(page: Page, context: BrowserContext) {
  const nova = await novoEvento(page);
  await nova.getByLabel("Título", { exact: true }).fill("Evento sintético");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await perderResposta(page);
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova.getByRole("alert")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const volta = await context.newPage();
  await volta.goto("/agenda");
  await expect(eventos(volta)).toHaveCount(1);
  return volta;
}

test("R3 evento já criado: a retomada avisa e não cria outro", async ({ page, context }) => {
  await pessoaComEscolha(page);
  const volta = await eventoSemRecibo(page, context);
  const nova = await novoEvento(volta);
  await nova.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(nova.getByText(JA_NA_AGENDA)).toBeVisible();
  await expect(nova.getByRole("button", { name: "Salvar compromisso" })).toBeDisabled();
  await nova.getByRole("button", { name: "Descartar rascunho" }).click();
  await expect(nova).toBeHidden();
  await expect(eventos(volta)).toHaveCount(1);
  const outra = await novoEvento(volta);
  await expect(outra.getByLabel("Título", { exact: true })).toBeVisible();
  await expect(outra.getByText(OFERTA)).toHaveCount(0);
});

test("evento excluído depois: a retomada cria com outro identificador", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  const volta = await eventoSemRecibo(page, context);
  await eventos(volta).first().click();
  const edicao = janela(volta, "Editar evento");
  await edicao.getByRole("button", { name: "Excluir", exact: true }).click();
  await edicao.getByRole("button", { name: "Excluir compromisso" }).click();
  await expect(eventos(volta)).toHaveCount(0);
  const nova = await novoEvento(volta);
  await nova.getByRole("button", { name: "Continuar", exact: true }).click();
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova).toBeHidden();
  await expect(eventos(volta)).toHaveCount(1);
});

test("R4 Novo evento com oferta aberta: Esc com texto novo pergunta antes", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  const antiga = await novoEvento(page);
  await antiga.getByLabel("Título", { exact: true }).fill("Texto antigo");
  await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const volta = await context.newPage();
  const nova = await novoEvento(volta);
  await expect(nova.getByText(OFERTA)).toBeVisible();
  const titulo = nova.getByLabel("Título", { exact: true });
  await titulo.fill("Texto novo");
  await volta.keyboard.press("Escape");
  await expect(nova.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await nova.getByRole("button", { name: "Continuar editando" }).click();
  await expect(titulo).toHaveValue("Texto novo");
  await nova.getByRole("button", { name: "Fechar" }).click();
  await nova.locator(".agenda-confirmacao").getByRole("button", { name: "Descartar" }).click();
  await expect(nova).toBeHidden();
  // O rascunho oferecido continua guardado.
  await expect((await novoEvento(volta)).getByText(OFERTA)).toBeVisible();
});

test("sem proteção, Esc no evento novo escrito pergunta antes", async ({ page }) => {
  await entrar(page, await criarConta());
  const nova = await novoEvento(page);
  await page.keyboard.press("Escape");
  await expect(nova).toBeHidden();
  await page.getByRole("button", { name: "Novo evento" }).first().click();
  await nova.getByLabel("Título", { exact: true }).fill("Texto sem proteção");
  await page.keyboard.press("Escape");
  await expect(nova.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await nova.locator(".agenda-confirmacao").getByRole("button", { name: "Descartar" }).click();
  await expect(nova).toBeHidden();
});

test("captura retomada: enquanto confere, nada se digita e a janela fica", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  const volta = await capturaSemRecibo(page, context);
  const reaberta = await capturar(volta);
  await reaberta.getByRole("button", { name: "Continuar", exact: true }).click();
  let liberar = () => {};
  const espera = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  await volta.route("**/api/v1/consultas/capturas**", async (rota) => {
    await espera;
    await rota.continue();
  });
  const salvar = reaberta.getByRole("button", { name: "Salvar", exact: true });
  await salvar.click();
  await expect(reaberta.getByLabel("O que você quer guardar?")).toHaveAttribute("readonly");
  await expect(salvar).toHaveAttribute("aria-busy", "true");
  await volta.keyboard.press("Escape");
  await expect(reaberta).toBeVisible();
  liberar();
  await expect(reaberta).toBeHidden();
  await expect(itens(volta)).toHaveText(["Ideia sintética"]);
});

test("duas abas com o mesmo rascunho de evento criam um evento só", async ({ page, context }) => {
  await pessoaComEscolha(page);
  const antiga = await novoEvento(page);
  await antiga.getByLabel("Título", { exact: true }).fill("Evento sintético");
  await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const retomar = async (aba: Page) => {
    const nova = await novoEvento(aba);
    const conferida = aba.waitForResponse((r) => r.url().includes("/consultas/detalheDoEvento"));
    await nova.getByRole("button", { name: "Continuar", exact: true }).click();
    await conferida;
    return nova;
  };
  const primeira = await context.newPage();
  const naPrimeira = await retomar(primeira);
  const segunda = await context.newPage();
  const naSegunda = await retomar(segunda);
  await naSegunda.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(naSegunda).toBeHidden();
  await naPrimeira.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(naPrimeira.getByText(JA_NA_AGENDA)).toBeVisible();
  await expect(eventos(segunda)).toHaveCount(1);
});

test("senha trocada e armazenamento que lança: a tela avisa e o botão volta", async ({
  page,
  context,
}) => {
  const pessoa = await pessoaComEscolha(page);
  await tarefaGuardada(context);
  await page.goto("/ajustes/perfil");
  await expect(page.getByLabel("Este navegador é meu")).toBeChecked();
  await page.route("**/api/trocar-senha", async (rota) => {
    await page.evaluate(() => {
      const original = Storage.prototype.getItem;
      Storage.prototype.getItem = function (chave) {
        if (chave === "rascunhos-geracao")
          throw new DOMException("Armazenamento sintético indisponível", "SecurityError");
        return original.call(this, chave);
      };
    });
    await rota.continue();
  });
  await trocarSenha(page, pessoa.senha);
  await expect(page.getByText(/rascunhos antigos podem ter se perdido/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Trocar a senha" })).not.toHaveAttribute(
    "aria-busy",
  );
});

async function tarefaGuardada(context: BrowserContext) {
  const aba = await context.newPage();
  await aba.goto("/tarefas");
  await aba.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const nova = janela(aba, "Nova tarefa");
  await nova.getByLabel("O que você precisa fazer?").fill("Texto guardado antes da senha");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await aba.close({ runBeforeUnload: false });
}

async function trocarSenha(page: Page, atual: string) {
  await page.getByLabel("Senha atual", { exact: true }).fill(atual);
  await page.getByLabel("Nova senha", { exact: true }).fill(NOVA_SENHA);
  await page.getByRole("button", { name: "Trocar a senha" }).click();
}

test("senha trocada com resposta 502: conta como resposta perdida", async ({ page, context }) => {
  const pessoa = await pessoaComEscolha(page);
  await tarefaGuardada(context);
  await page.goto("/ajustes/perfil");
  await page.route("**/api/trocar-senha", async (rota) => {
    await rota.fetch();
    await rota.fulfill({ status: 502, body: "" });
  });
  await trocarSenha(page, pessoa.senha);
  // O aviso só sai depois de a tela tentar a chave nova.
  await expect(page.getByText(/A senha pode já ter sido trocada/)).toBeVisible();
  await context.clearCookies({ name: /session/ });
  const volta = await context.newPage();
  await entrar(volta, { ...pessoa, senha: NOVA_SENHA });
  await volta.goto("/tarefas");
  await volta.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await expect(janela(volta, "Nova tarefa").getByText(OFERTA)).toBeVisible();
});

test("geração trocada durante a troca de senha: a tela diz que pode ter perdido", async ({
  page,
  context,
}) => {
  const pessoa = await pessoaComEscolha(page);
  await tarefaGuardada(context);
  await page.goto("/ajustes/perfil");
  await expect(page.getByLabel("Este navegador é meu")).toBeChecked();
  await page.route("**/api/trocar-senha", async (rota) => {
    // Depois de conferido o depósito, outra aba renova a geração.
    await page.evaluate(() => localStorage.setItem("rascunhos-geracao", "geracao-de-outra-aba"));
    await rota.continue();
  });
  await trocarSenha(page, pessoa.senha);
  await expect(page.getByText(/rascunhos antigos podem ter se perdido/)).toBeVisible();
});

const novaTarefa = async (page: Page) => {
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  return janela(page, "Nova tarefa");
};

test("Nova tarefa com oferta aberta: fechar pergunta antes e guarda o oferecido", async ({
  page,
  context,
}) => {
  context.setDefaultTimeout(10_000);
  await pessoaComEscolha(page);
  const antiga = await novaTarefa(page);
  await antiga.getByLabel("O que você precisa fazer?").fill("Texto antigo");
  await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const volta = await context.newPage();
  const nova = await novaTarefa(volta);
  await expect(nova.getByText(OFERTA)).toBeVisible();
  const titulo = nova.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto novo");
  const pergunta = nova.getByRole("heading", { name: "Descartar alterações?" });
  for (const sair of [
    () => volta.keyboard.press("Escape"),
    () => volta.goBack(),
    () => nova.getByRole("button", { name: "Fechar" }).click(),
    () => nova.getByRole("button", { name: "Cancelar", exact: true }).click(),
  ]) {
    await sair();
    await expect(pergunta).toBeVisible();
    await nova.getByRole("button", { name: "Continuar editando" }).click();
    await expect(titulo).toHaveValue("Texto novo");
  }
  await volta.keyboard.press("Escape");
  await nova.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(nova).toBeHidden();
  await expect((await novaTarefa(volta)).getByText(OFERTA)).toBeVisible();
});

test("Nova tarefa com a gravação recusada: Esc pergunta antes", async ({ page }) => {
  await pessoaComEscolha(page);
  await page.goto("/tarefas");
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (chave, valor) {
      if (chave !== "rascunhos") return original.call(this, chave, valor);
      throw new DOMException("Armazenamento sintético indisponível", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const nova = janela(page, "Nova tarefa");
  await nova.getByLabel("O que você precisa fazer?").fill("Texto sem proteção");
  await expect(nova.getByText("O texto depende desta aba aberta.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nova.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await nova.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(nova).toBeHidden();
});
