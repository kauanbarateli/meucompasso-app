/** Os casos em que o texto sumia sem aviso (revisão do MC02-08, V1 a V4) e os acertos de junto. */
import type { BrowserContext, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import {
  type Acesso,
  cartaoDaNota,
  criarConta,
  entrar,
  expect,
  fecharSemRede,
  notaSalva,
  test,
} from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O rascunho protegido é web.");
test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

const PROTEGIDO = "Rascunho protegido neste navegador.";
const OFERTA = "Há um rascunho para retomar.";
const SO_NA_ABA = "O que você escreve agora depende desta aba até você escolher.";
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

async function novoEvento(page: Page, titulo?: string) {
  await page.goto("/agenda");
  await page
    .getByRole("button", { name: /Criar evento às 08:00/ })
    .first()
    .click();
  const nova = janela(page, "Novo evento");
  if (titulo) await nova.getByLabel("Título", { exact: true }).fill(titulo);
  return nova;
}

/** Outro aparelho da mesma pessoa. */
async function outroAparelho(
  abrir: () => Promise<BrowserContext>,
  pessoa: Acesso,
  fazer: (page: Page) => Promise<void>,
) {
  const fora = await abrir();
  const page = await fora.newPage();
  await entrar(page, pessoa);
  await fazer(page);
  await fora.close();
}

test("V1 evento simples que muda de dia continua com o rascunho", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const pessoa = await pessoaComEscolha(page);
  const evento = (aba: Page) => aba.getByRole("button", { name: /^Evento sintético/ }).first();
  const nova = await novoEvento(page, "Evento sintético");
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova).toBeHidden();
  await evento(page).click();
  const edicao = janela(page, "Editar evento");
  await edicao.getByLabel("Descrição (opcional)").fill("Pauta sintética demorada");
  await expect(edicao.getByText(PROTEGIDO)).toBeVisible();
  await page.close({ runBeforeUnload: false });

  await outroAparelho(
    () =>
      browser.newContext({
        ...(baseURL && { baseURL }),
        locale: "pt-BR",
        timezoneId: "America/Sao_Paulo",
      }),
    pessoa,
    async (longe) => {
      await longe.goto("/agenda");
      await evento(longe).click();
      const externa = janela(longe, "Editar evento");
      const data = externa.getByLabel("Data", { exact: true });
      const antes = await data.inputValue();
      const depois = new Date(Date.parse(`${antes}T00:00:00Z`) + 86_400_000);
      await data.fill(depois.toISOString().slice(0, 10));
      await externa.getByRole("button", { name: "Salvar compromisso" }).click();
      await expect(externa).toBeHidden();
    },
  );

  const volta = await context.newPage();
  await volta.goto("/agenda");
  await evento(volta).click();
  const folha = janela(volta, "Editar evento");
  await folha.getByRole("button", { name: "Continuar", exact: true }).click();
  const comparacao = folha.getByRole("region", { name: "Comparar compromisso" });
  await expect(comparacao).toContainText("Data");
  await expect(comparacao).toContainText("Pauta sintética demorada");
});

test("V2 com a oferta aberta, a tela diz que o texto novo depende da aba", async ({
  page,
  context,
}) => {
  await pessoaComEscolha(page);
  for (const [tela, botao, nome, campo] of [
    ["/", "Capturar", "Capturar", "O que você quer guardar?"],
    ["/tarefas", "Adicionar tarefa", "Nova tarefa", "O que você precisa fazer?"],
    ["/agenda", "Novo evento", "Novo evento", "Título"],
  ] as const) {
    const abrir = async (aba: Page) => {
      await aba.goto(tela);
      await aba.getByRole("button", { name: botao }).first().click();
      return janela(aba, nome);
    };
    const primeira = await context.newPage();
    const antiga = await abrir(primeira);
    await antiga.getByLabel(campo, { exact: true }).fill("Texto antigo");
    await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
    await primeira.close({ runBeforeUnload: false });
    const segunda = await context.newPage();
    const nova = await abrir(segunda);
    await expect(nova.getByText(OFERTA)).toBeVisible();
    await expect(nova.getByText(SO_NA_ABA)).toHaveCount(0);
    await nova.getByLabel(campo, { exact: true }).fill("Texto novo");
    await expect(nova.getByText(SO_NA_ABA)).toBeVisible();
    // Fechar a aba agora pergunta, também no Novo evento.
    const pergunta = segunda.waitForEvent("dialog");
    void segunda.close({ runBeforeUnload: true });
    const aviso = await pergunta;
    expect(aviso.type(), nome).toBe("beforeunload");
    await aviso.accept();
  }
});

test("V3 a senha troca e a resposta se perde: o texto guardado volta", async ({
  page,
  context,
}) => {
  const pessoa = await pessoaComEscolha(page);
  const senha = "nova senha sintética de proteção";
  const primeira = await context.newPage();
  await primeira.goto("/tarefas");
  await primeira.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const antiga = janela(primeira, "Nova tarefa");
  await antiga.getByLabel("O que você precisa fazer?").fill("Texto guardado antes da senha");
  await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
  await primeira.close({ runBeforeUnload: false });
  await page.goto("/ajustes/perfil");
  await page.route("**/api/trocar-senha", async (rota) => {
    await rota.fetch();
    await rota.abort("connectionfailed");
  });
  const chave = page.waitForResponse("**/api/v1/rascunhos/chave");
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill(senha);
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(page.getByText(/A senha pode já ter sido trocada/)).toBeVisible();
  const conseguiu = (await chave).ok();
  // Sem a chave nova, a tela diz o risco e deixa de prometer proteção.
  if (!conseguiu) {
    await expect(page.getByText(/rascunhos guardados podem ter se perdido/)).toBeVisible();
    await expect(page.getByLabel("Este navegador é meu")).not.toBeChecked();
    return;
  }
  await context.clearCookies({ name: /session/ });
  const volta = await context.newPage();
  await entrar(volta, { ...pessoa, senha });
  await volta.goto("/tarefas");
  await volta.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await expect(janela(volta, "Nova tarefa").getByText(OFERTA)).toBeVisible();
});

test("V3 sem a chave depois da resposta perdida, a tela avisa e deixa de prometer", async ({
  page,
}) => {
  const pessoa = await pessoaComEscolha(page);
  let perdida = false;
  await page.route("**/api/trocar-senha", async (rota) => {
    perdida = true;
    await rota.abort("connectionfailed");
  });
  await page.route("**/api/v1/rascunhos/chave", (rota) =>
    perdida ? rota.fulfill({ status: 401 }) : rota.continue(),
  );
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill("nova senha sintética de proteção");
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(page.getByText(/rascunhos guardados podem ter se perdido/)).toBeVisible();
  await expect(page.getByText(/Copie o que está aberto/)).toBeVisible();
  await expect(page.getByLabel("Este navegador é meu")).not.toBeChecked();
});

test("geração renovada por outra aba: a troca de senha conserva o rascunho", async ({
  page,
  context,
}) => {
  const pessoa = await pessoaComEscolha(page);
  const senha = "nova senha sintética de proteção";
  const primeira = await context.newPage();
  await primeira.goto("/tarefas");
  await primeira.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const antiga = janela(primeira, "Nova tarefa");
  await antiga.getByLabel("O que você precisa fazer?").fill("Texto de antes da geração nova");
  await expect(antiga.getByText(PROTEGIDO)).toBeVisible();
  await primeira.close({ runBeforeUnload: false });
  await page.goto("/ajustes/perfil");
  await expect(page.getByLabel("Este navegador é meu")).toBeChecked();
  // Como ficaria se o aviso da outra aba não chegasse a esta.
  await page.evaluate(() => localStorage.setItem("rascunhos-geracao", "geracao-de-outra-aba"));
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill(senha);
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(page.getByText(/^Senha trocada\. Os outros aparelhos/)).toBeVisible();
  const volta = await context.newPage();
  await volta.goto("/tarefas");
  await volta.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await expect(janela(volta, "Nova tarefa").getByText(OFERTA)).toBeVisible();
});

test("V4 nota mudada: o editor fica parado enquanto o Continuar espera", async ({
  page,
  context,
}) => {
  // Um passo que travar diz o nome, em vez de só esgotar o caso.
  context.setDefaultTimeout(10_000);
  await pessoaComEscolha(page);
  const texto = (aba: Page) => aba.getByRole("textbox", { name: "Texto da nota" });
  // O relógio passa da pausa de quem escreve sem o caso ficar parado nela.
  const salva = async (aba: Page) => {
    await aba.clock.fastForward(6_000);
    await expect(notaSalva(aba)).toBeVisible();
  };
  const abrir = async (aba: Page) => {
    await aba.goto(ENDERECOS.notas);
    await cartaoDaNota(aba, "Ata sintética").click();
    await texto(aba).click();
  };
  await page.clock.install();
  await page.goto(ENDERECOS.notas);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  // Digitado antes de o título ter o foco, o começo se perde.
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await page.keyboard.type("Ata sintética");
  await texto(page).click();
  await page.keyboard.type("Primeira linha");
  await salva(page);
  await page.route("**/api/v1/comandos", (rota) => rota.abort("connectionfailed"));
  await page.keyboard.type(" e o rascunho guardado");
  await expect(page.getByText(PROTEGIDO)).toBeVisible();
  await fecharSemRede(page);
  const outra = await context.newPage();
  await abrir(outra);
  await outra.keyboard.press("ControlOrMeta+a");
  await outra.keyboard.type("Texto de outro lugar");
  await salva(outra);
  await outra.close({ runBeforeUnload: false });

  const volta = await context.newPage();
  await abrir(volta);
  let liberar = () => {};
  const espera = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  await volta.route("**/api/v1/consultas/versoesDaNota**", async (rota) => {
    await espera;
    await rota.continue();
  });
  await volta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(volta.getByText("Conferindo o rascunho guardado…")).toBeVisible();
  await expect(texto(volta)).toHaveAttribute("contenteditable", "false");
  await expect(volta.getByRole("textbox", { name: "Título" })).toHaveAttribute("readonly");
  liberar();
  await expect(volta.getByRole("heading", { name: "Duas versões" })).toBeVisible();
});

test("evento novo sem recibo, reaberto e reenviado, não volta a oferecer o rascunho", async ({
  page,
}) => {
  // Um passo que travar diz o nome, em vez de só esgotar o caso.
  page.setDefaultTimeout(10_000);
  await pessoaComEscolha(page);
  const nova = await novoEvento(page, "Evento sem recibo");
  await expect(nova.getByText(PROTEGIDO)).toBeVisible();
  await page.route(
    "**/api/v1/comandos",
    async (rota) => {
      await rota.fetch();
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  await nova.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(nova.getByRole("alert")).toBeVisible();
  await nova.getByRole("button", { name: "Fechar" }).click();
  // O pedido chegou, e a semana relida mostra o evento em cima das 08:00: reabre-se pelo botão.
  await page.getByRole("button", { name: "Novo evento" }).first().click();
  // Reaberta com o pedido sem recibo, a janela oferece o reenvio.
  await nova.getByRole("button", { name: "Enviar novamente" }).click();
  await expect(nova).toBeHidden();
  await page.getByRole("button", { name: "Novo evento" }).first().click();
  await expect(nova.getByLabel("Título", { exact: true })).toBeVisible();
  await expect(nova.getByText(OFERTA)).toHaveCount(0);
});

test("o aviso de limpeza some quando a limpeza se completa", async ({ page }) => {
  await pessoaComEscolha(page);
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const nova = janela(page, "Nova tarefa");
  await nova.getByLabel("O que você precisa fazer?").fill("Tarefa sintética para descartar");
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  const tarefa = page.getByRole("button", { name: "Tarefa sintética para descartar", exact: true });
  await tarefa.click();
  const folha = janela(page, "Detalhes da tarefa");
  await folha.getByLabel("Título", { exact: true }).fill("Alteração sintética");
  await expect(folha.getByText(PROTEGIDO)).toBeVisible();
  // Só a primeira gravação falha: a da limpeza.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (chave, valor) {
      if (chave !== "rascunhos") return original.call(this, chave, valor);
      Storage.prototype.setItem = original;
      throw new DOMException("Armazenamento sintético indisponível", "QuotaExceededError");
    };
  });
  await folha.getByRole("button", { name: "Cancelar", exact: true }).click();
  await folha.getByRole("button", { name: "Descartar", exact: true }).click();
  const limpeza = page.getByText("Não foi possível apagar um rascunho deste navegador.");
  await expect(limpeza).toBeVisible();
  await tarefa.click();
  await folha.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(limpeza).toHaveCount(0);
});
