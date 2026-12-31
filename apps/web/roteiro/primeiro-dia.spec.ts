/**
 * O primeiro dia de quem vai usar: conta criada pela tela, serviço e banco de verdade, nenhum
 * provedor de fora de verdade ligado. Nada é semeado e nada é pedido à API por fora da tela. Cada parte é
 * uma pessoa sintética, do começo ao fim dela.
 *
 * Reprova em qualquer passo, com o nome do passo: falha genérica na tela, erro no console,
 * resposta 4xx ou 5xx que ninguém esperava, ou tela sem conteúdo.
 *
 * Há dois jeitos de rodar. No ambiente de uso (`roteiro:uso`), que é o de quem vai testar, o
 * arquivo vai e volta, a cópia dos dados é baixada e conferida, o e-mail é confirmado pela caixa
 * da máquina e o Cofre aparece com o aviso. Numa compilação comum (`roteiro`) só os arquivos são
 * simulados: não há e-mail, Cofre nem serviço para conectar, e a tela diz.
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { diaCivilDe, fuso, instante } from "@app/base/tempo";
import type { Locator, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { preencherSenha } from "./cadastro-pela-tela.ts";
import { cartaoDaNota, expect, notaSalva, passarPelaConfiguracao, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O primeiro dia começa no cadastro, que é da web.");
test.describe.configure({ mode: "parallel" });
test.setTimeout(240_000);
// Ação que não sai em 30 s é tela que não responde: o relatório diz qual e em que linha, em vez de
// só estourar o tempo do roteiro. Vale também para a espera de resposta e de arquivo baixado.
test.use({ actionTimeout: 30_000 });

const EM_USO = process.env.ROTEIRO_USO === "1";
const AVISO_DO_COFRE = "Só para teste. Não guarde senha de verdade ainda.";
const FALHA = /Não foi possível|Sem resposta\.|Tente de novo|Algo deu errado|Erro inesperado/;

/** Junta o que deu errado fora da vista. Cada passo cobra o que se juntou nele. */
function vigiar(page: Page) {
  const problemas: string[] = [];
  /** Entre "Sair" e a entrada, o que ainda estava no ar volta sem sessão. */
  const sessao = { encerrada: false };
  page.on("pageerror", (erro) => problemas.push(`erro na página: ${erro.message}`));
  page.on("console", (mensagem) => {
    // O pedido recusado já entra pela resposta, com o caminho dele.
    if (mensagem.type() !== "error" || mensagem.text().startsWith("Failed to load resource"))
      return;
    problemas.push(`console: ${mensagem.text()}`);
  });
  page.on("response", (resposta) => {
    if (resposta.status() < 400) return;
    if (sessao.encerrada && resposta.status() === 401) return;
    const caminho = new URL(resposta.url()).pathname;
    problemas.push(`${resposta.status()} ${resposta.request().method()} ${caminho}`);
  });

  async function passo(nome: string, acao: () => Promise<void>) {
    await test.step(nome, async () => {
      await acao();
      await expect(page.locator("body"), `${nome}: tela em branco`).toContainText(/\S/);
      await expect(
        page.locator("main").getByText(FALHA).filter({ visible: true }),
        `${nome}: falha na tela`,
      ).toHaveCount(0);
      expect(problemas.splice(0), `${nome}: erros no caminho`).toEqual([]);
    });
  }
  return Object.assign(passo, { sessao });
}

const novaPessoa = () => ({
  nome: "Clara Sintética",
  email: `${randomBytes(6).toString("hex")}@exemplo.invalid`,
  senha: `cavalo-${randomBytes(6).toString("hex")}`,
});
type Pessoa = ReturnType<typeof novaPessoa>;

type Modo = "ponteiro" | "teclado";
const acionar = (alvo: Locator, com: Modo) =>
  com === "teclado" ? alvo.press("Enter") : alvo.click();

const janela = (page: Page, nome: string | RegExp) => page.getByRole("dialog", { name: nome });
const botao = (dentro: Page | Locator, nome: string) =>
  dentro.getByRole("button", { name: nome, exact: true });
const bloco = (page: Page, titulo: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: titulo, exact: true }) });
const menu = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });

async function irPara(page: Page, titulo: string, endereco: string, com: Modo = "ponteiro") {
  // O painel completo inclui os destinos que não estão nos atalhos da conta.
  if (!(await menu(page).locator(`a[href="${endereco}"]`).isVisible()))
    await acionar(page.getByRole("button", { name: "Abrir menu", exact: true }), com);
  await acionar(menu(page).locator(`a[href="${endereco}"]`), com);
  await expect(page.getByRole("heading", { level: 1, name: titulo, exact: true })).toBeVisible();
}

async function irAoPainel(page: Page) {
  await menu(page).locator(`a[href="${ENDERECOS.painel}"]`).click();
  await expect(bloco(page, "Tarefas de hoje")).toBeVisible();
}

async function irAosAjustes(page: Page) {
  await page.getByRole("link", { name: /Minha conta/i }).click();
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
}

/** Faz a ação e espera o serviço responder ao envio dela. */
async function enviando(page: Page, acao: () => Promise<void>) {
  const resposta = page.waitForResponse("**/api/v1/comandos");
  await acao();
  await resposta;
}

/** Da página pública até o primeiro acesso, marcando o aceite. */
async function criarConta(page: Page, com: Modo = "ponteiro"): Promise<Pessoa> {
  const pessoa = novaPessoa();
  await page.goto(ENDERECOS.painel);
  await acionar(page.getByRole("main").getByRole("link", { name: "Criar conta" }).first(), com);
  await expect(page).toHaveURL(/\/criar-conta$/);
  await page.getByLabel("Nome", { exact: true }).fill(pessoa.nome);
  await page.getByLabel("E-mail", { exact: true }).fill(pessoa.email);
  const aceite = page.getByRole("checkbox", { name: /li e aceito/i });
  if (com === "teclado") await aceite.press("Space");
  else await aceite.check();
  await expect(aceite).toBeChecked();
  await acionar(botao(page, "Continuar"), com);
  await preencherSenha(page, pessoa.senha);
  await acionar(botao(page, "Criar conta e continuar"), com);
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await passarPelaConfiguracao(page);
  await expect(page.getByLabel("Título da tarefa")).toBeVisible();
  return pessoa;
}

/** Um PDF mínimo com uma marca que se reconhece depois, no arquivo baixado e na cópia. */
const pdf = (marca: string) => Buffer.from(`%PDF-1.4\n% ${marca}\n%%EOF\n`);

async function enviarArquivo(page: Page, nome: string, bytes: Buffer) {
  await page
    .locator('input[aria-label="Adicionar arquivo"]')
    .setInputFiles({ name: nome, mimeType: "application/pdf", buffer: bytes });
  // A moldura do Drive também é uma seção com o título dentro: o bloco é o de dentro. Enquanto
  // envia, o nome está só na lista de envios; o menu de ações é do arquivo já guardado.
  const arquivos = page.locator("section.bloco", {
    has: page.getByRole("heading", { name: "Arquivos", exact: true }),
  });
  await expect(arquivos.locator(`summary[aria-label="Ações de ${nome}"]`)).toBeVisible({
    timeout: 30_000,
  });
}

/** O que foi baixado, inteiro. */
async function baixar(page: Page, alvo: Locator) {
  const baixado = page.waitForEvent("download");
  await alvo.click();
  return readFile(await (await baixado).path());
}

async function pularPrimeiroAcesso(page: Page) {
  await botao(page, "Fazer depois").click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(bloco(page, "Tarefas de hoje")).toBeVisible();
}

test("aceita o primeiro acesso e acha a tarefa no Painel e em Tarefas", async ({ page }) => {
  const passo = vigiar(page);
  const TITULO = "Separar os documentos";
  const noPainel = () => bloco(page, "Tarefas de hoje").getByRole("listitem");

  await passo("criar a conta pelo teclado", async () => {
    await criarConta(page, "teclado");
  });
  await passo("salvar a primeira tarefa", async () => {
    await page.getByLabel("Título da tarefa").fill(TITULO);
    await expect(page.getByRole("region", { name: "Seu painel" })).toContainText(TITULO);
    await botao(page, "Salvar no painel").press("Enter");
    await expect(page).toHaveURL(ENDERECOS.painel);
    await expect(noPainel()).toContainText([TITULO]);
    await expect(bloco(page, "Tarefas de hoje")).toContainText("0 de 1 concluída");
  });
  await passo("recarregar o Painel", async () => {
    await page.reload();
    await expect(noPainel()).toHaveCount(1);
    await expect(noPainel()).toContainText([TITULO]);
  });
  await passo("abrir Tarefas", async () => {
    await irPara(page, "Tarefas", ENDERECOS.tarefas, "teclado");
    await expect(botao(page, TITULO)).toBeVisible();
  });
});

test("pula o primeiro acesso: cada área vazia diz o próximo passo", async ({ page }) => {
  const passo = vigiar(page);
  const vazio = (texto: string | RegExp) => expect(page.getByText(texto).first()).toBeVisible();

  await passo("criar a conta", async () => {
    await criarConta(page);
  });
  await passo("pular o primeiro acesso", () => pularPrimeiroAcesso(page));
  await passo("Painel vazio", async () => {
    await vazio("Nenhuma tarefa para hoje.");
    await vazio("Nenhum hábito ainda.");
    await vazio("Qual é a próxima conta?");
    await vazio("Nenhum projeto em andamento.");
    await vazio("Você pode registrar só o tempo.");
    await expect(
      bloco(page, "Agenda").getByRole("button", { name: "Adicionar compromisso" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
    await expect(menu(page).getByRole("link", { name: "Cofre" })).toHaveCount(EM_USO ? 1 : 0);
  });
  await passo("Tarefas vazia", async () => {
    await irPara(page, "Tarefas", ENDERECOS.tarefas);
    await expect(botao(page, "Adicionar tarefa")).toBeEnabled();
  });
  await passo("Agenda vazia", async () => {
    await irPara(page, "Agenda", ENDERECOS.agenda);
    await vazio("Nenhum compromisso nesta semana.");
    await expect(botao(page, "Novo evento")).toBeEnabled();
  });
  await passo("Projetos vazia", async () => {
    await irPara(page, "Projetos", ENDERECOS.projetos);
    await vazio("Crie um projeto para reunir tarefas e prazos.");
    await expect(botao(page, "Novo projeto")).toBeEnabled();
  });
  await passo("Hábitos vazia", async () => {
    await irPara(page, "Hábitos", ENDERECOS.habitos);
    await vazio("Nenhum hábito ainda");
    await expect(botao(page, "Novo hábito")).toBeEnabled();
  });
  await passo("Notas vazia", async () => {
    await irPara(page, "Notas", ENDERECOS.notas);
    await vazio("Nenhuma nota aqui.");
    await expect(botao(page, "Nova nota")).toBeEnabled();
  });
  await passo("Finanças vazia", async () => {
    await irPara(page, "Finanças", ENDERECOS.financas);
    await vazio("Nenhuma conta a pagar neste mês.");
    await vazio("Nenhum lançamento neste mês.");
    await expect(botao(page, "Adicionar conta bancária")).toBeEnabled();
  });
  await passo("Biblioteca vazia", async () => {
    await irPara(page, "Biblioteca", ENDERECOS.biblioteca);
    await vazio("Adicione um livro para acompanhar sua leitura.");
    await expect(botao(page, "Adicionar filme ou série")).toBeEnabled();
  });
  await passo("Drive vazio", async () => {
    await irPara(page, "Drive", ENDERECOS.drive);
    await vazio("Esta pasta está vazia.");
    await expect(botao(page, "Nova pasta")).toBeEnabled();
  });
  if (EM_USO) {
    await passo("Cofre com o aviso de teste", async () => {
      await irPara(page, "Cofre", "/cofre");
      await vazio(AVISO_DO_COFRE);
    });
  }
  await passo("Capturas vazia", async () => {
    await page.goto(ENDERECOS.capturas);
    await vazio("Nada pendente");
  });
  await passo("Ajustes: o que é de fora aparece como não ligado", async () => {
    await irAosAjustes(page);
    await page.locator("#abrir-ajustes-conexoes").click();
    // No ambiente de uso há simuladores para conectar; nenhum vem conectado.
    await vazio(EM_USO ? "Nenhum serviço conectado." : "Ainda não há serviço para conectar.");
    await expect(page.getByText("o Google daqui é simulado")).toHaveCount(EM_USO ? 1 : 0);
    await page.locator(".ajustes-voltar").click();
    await page.locator("#abrir-ajustes-inteligencia-artificial").click();
    await vazio("A inteligência artificial está indisponível.");
    await page.locator(".ajustes-voltar").click();
    await page.locator("#abrir-ajustes-dispositivos").click();
    await vazio("Nenhum dispositivo de transcrição conectado.");
    await page.locator(".ajustes-voltar").click();
    await page.locator("#abrir-ajustes-avisos").click();
    await vazio(/Desligar cancela os próximos avisos/);
    await expect(
      page.getByRole("checkbox", { name: "Receber avisos de contas a pagar por e-mail" }),
    ).toHaveCount(EM_USO ? 1 : 0);
  });
});

/** Uma pessoa nova, já no Painel: cada área tem a sua, e o que travar diz qual área é. */
async function entrarNoPainel(page: Page) {
  const passo = vigiar(page);
  await passo("criar a conta", async () => {
    await criarConta(page);
  });
  await passo("pular o primeiro acesso", () => pularPrimeiroAcesso(page));
  return passo;
}

/** Recarrega a tela da área: o que foi criado continua lá. */
async function conferir(page: Page, titulo: string, endereco: string, alvos: Locator[]) {
  await irPara(page, titulo, endereco);
  await page.reload();
  for (const alvo of alvos) await expect(alvo.first()).toBeVisible();
}

async function recarregarOPainel(page: Page) {
  await irAoPainel(page);
  await page.reload();
}

async function novaTarefa(page: Page, titulo: string, com: Modo = "ponteiro") {
  await acionar(botao(page, "Adicionar tarefa"), com);
  const nova = janela(page, "Nova tarefa");
  const campo = nova.getByLabel("O que você precisa fazer?");
  await campo.fill(titulo);
  if (com === "teclado") await campo.press("Enter");
  else await botao(nova, "Salvar tarefa").click();
  await acionar(botao(page, "Voltar às tarefas"), com);
  await expect(botao(page, titulo)).toBeVisible();
}

/** Cria e fica na página do projeto. */
async function novoProjeto(page: Page, nome: string, com: Modo = "ponteiro") {
  await acionar(botao(page, "Novo projeto"), com);
  const novo = janela(page, "Novo projeto");
  const campo = novo.getByLabel("Nome do projeto");
  await campo.fill(nome);
  if (com === "teclado") await campo.press("Enter");
  else await botao(novo, "Salvar").click();
  await expect(page.getByRole("heading", { level: 1, name: nome })).toBeVisible();
}

async function novaNota(page: Page, titulo: string, com: Modo = "ponteiro") {
  await acionar(botao(page, "Nova nota"), com);
  const campo = page.getByRole("textbox", { name: "Título" });
  await expect(campo).toBeFocused();
  await page.keyboard.type(titulo);
  const texto = page.getByRole("textbox", { name: "Texto da nota" });
  await texto.click();
  await page.keyboard.type("Primeira anotação.");
  // Com o texto já na nota, o "Salvo" à vista só volta quando o serviço o recebeu.
  await expect(texto).toContainText("Primeira anotação.");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });
}

test("cria tarefas e projetos, recarrega e confere o Painel", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("tarefas, com ponteiro e com teclado", async () => {
    await irPara(page, "Tarefas", ENDERECOS.tarefas);
    await novaTarefa(page, "Entregar o relatório");
    await novaTarefa(page, "Ligar para a escola", "teclado");
  });
  await passo("projeto com tarefa", async () => {
    await irPara(page, "Projetos", ENDERECOS.projetos);
    await novoProjeto(page, "Mudança de casa", "teclado");
    await botao(page, "‹ Todos os projetos").press("Enter");
    await novoProjeto(page, "Jardim de inverno");
    await botao(page, "Nova tarefa").click();
    const tarefa = janela(page, "Nova tarefa");
    await tarefa.getByLabel("Tarefa", { exact: true }).fill("Comprar terra");
    await botao(tarefa, "Salvar").click();
    await expect(tarefa).toHaveCount(0);
    await expect(bloco(page, "Tarefas do projeto")).toContainText("Comprar terra");
  });
  await passo("recarregar o Painel: os mesmos números das áreas", async () => {
    await recarregarOPainel(page);
    const contador = await page.locator(".menu-contador").getAttribute("aria-label");
    expect(contador).toMatch(/\d+ tarefas em aberto/);
    const abertas = Number(contador?.match(/\d+/)?.[0]);
    await expect(bloco(page, "Tarefas de hoje")).toContainText(
      `0 de ${abertas} ${abertas === 1 ? "concluída" : "concluídas"}`,
    );
    await expect(bloco(page, "Tarefas de hoje")).toContainText("Entregar o relatório");
    await expect(bloco(page, "Projetos")).toContainText("Jardim de inverno");
    await expect(bloco(page, "Projetos")).toContainText("Mudança de casa");
  });
  await passo("recarregar cada área: tudo continua lá", async () => {
    await conferir(page, "Tarefas", ENDERECOS.tarefas, [
      botao(page, "Entregar o relatório"),
      botao(page, "Ligar para a escola"),
      botao(page, "Comprar terra"),
    ]);
    await conferir(page, "Projetos", ENDERECOS.projetos, [
      page.getByRole("button", { name: /Pasta Jardim de inverno/ }),
      page.getByRole("button", { name: /Pasta Mudança de casa/ }),
    ]);
  });
});

test("cria notas, com ponteiro e com teclado, e recarrega", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("notas, com ponteiro e com teclado", async () => {
    await irPara(page, "Notas", ENDERECOS.notas);
    await novaNota(page, "Receita de pão");
    await novaNota(page, "Ideias de viagem", "teclado");
    await expect(cartaoDaNota(page, "Receita de pão")).toBeVisible();
  });
  await passo("recarregar Notas", () =>
    conferir(page, "Notas", ENDERECOS.notas, [
      cartaoDaNota(page, "Receita de pão"),
      cartaoDaNota(page, "Ideias de viagem"),
    ]),
  );
});

test("cria compromissos, com ponteiro e com teclado, e recarrega", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("compromissos, com ponteiro e com teclado", async () => {
    await irPara(page, "Agenda", ENDERECOS.agenda);
    // O segundo vai até a meia-noite: o Painel esconde o que já terminou, a qualquer hora do teste.
    for (const [titulo, hora, com] of [
      ["Revisão do contrato", "22:00", "ponteiro"],
      ["Consulta de rotina", "23:30", "teclado"],
    ] as const) {
      await acionar(botao(page, "Novo evento"), com);
      const novo = janela(page, "Novo evento");
      await novo.getByLabel("Título", { exact: true }).fill(titulo);
      await novo.getByLabel("Horário", { exact: true }).fill(hora);
      await acionar(botao(novo, "Salvar compromisso"), com);
      await expect(novo).toBeHidden();
      await expect(page.getByRole("button", { name: new RegExp(titulo) }).first()).toBeVisible();
    }
  });
  await passo("recarregar o Painel e a Agenda", async () => {
    await recarregarOPainel(page);
    await expect(bloco(page, "Agenda")).toContainText("Consulta de rotina");
    await conferir(page, "Agenda", ENDERECOS.agenda, [
      page.getByRole("button", { name: /Revisão do contrato/ }),
      page.getByRole("button", { name: /Consulta de rotina/ }),
    ]);
  });
});

test("cria hábitos, marca o dia e recarrega", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("hábitos criados e marcados", async () => {
    await irPara(page, "Hábitos", ENDERECOS.habitos);
    for (const [nome, com] of [
      ["Caminhar", "ponteiro"],
      ["Alongar", "teclado"],
    ] as const) {
      await acionar(botao(page, "Novo hábito"), com);
      const novo = janela(page, "Novo hábito");
      await novo.getByLabel("Nome do hábito").fill(nome);
      await acionar(botao(novo, "Salvar"), com);
      await expect(novo).toHaveCount(0);
      const dia = page.getByRole("button", { name: new RegExp(`^${nome}, .*, hoje$`) });
      await enviando(page, () => acionar(dia, com));
      await expect(dia).toHaveAttribute("aria-pressed", "true");
    }
  });
  await passo("recarregar o Painel e Hábitos", async () => {
    await recarregarOPainel(page);
    await expect(bloco(page, "Hábitos")).toContainText("Caminhar");
    await conferir(page, "Hábitos", ENDERECOS.habitos, [
      page.getByRole("button", { name: /^Caminhar, .*, hoje$/, pressed: true }),
      page.getByRole("button", { name: /^Alongar, .*, hoje$/, pressed: true }),
    ]);
  });
});

test("cria um livro e uma série e recarrega", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("livro e série", async () => {
    await irPara(page, "Biblioteca", ENDERECOS.biblioteca);
    await botao(page, "Adicionar livro").click();
    const livro = janela(page, "Adicionar livro");
    await livro.getByLabel("Título").fill("Design para todos");
    await livro.getByLabel("Autor", { exact: true }).fill("Autoria sintética");
    await livro.getByLabel("Página atual").fill("12");
    await livro.getByLabel("Total de páginas").fill("240");
    await botao(livro, "Adicionar ao painel").click();
    await expect(livro).toHaveCount(0);
    await expect(page.locator(".biblioteca-livro-titulo")).toHaveText("Design para todos");

    await botao(page, "Adicionar filme ou série").press("Enter");
    const serie = janela(page, "Adicionar filme ou série");
    await serie.getByLabel("Título").fill("Cidades invisíveis");
    await serie.getByLabel("1ª temporada (opcional)").fill("8");
    await botao(serie, "Adicionar").press("Enter");
    await expect(serie).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Filmes e séries" })).toContainText(
      "Cidades invisíveis",
    );
  });

  await passo("recarregar o Painel e a Biblioteca", async () => {
    await recarregarOPainel(page);
    await expect(bloco(page, "Leitura atual")).toContainText("Design para todos");
    await conferir(page, "Biblioteca", ENDERECOS.biblioteca, [
      page.locator(".biblioteca-livro-titulo"),
      page.getByRole("list", { name: "Filmes e séries" }).getByText("Cidades invisíveis"),
    ]);
  });
});

test("cria a conta bancária, o lançamento e a conta a pagar e recarrega", async ({ page }) => {
  const passo = await entrarNoPainel(page);
  const hoje = diaCivilDe(instante(new Date().toISOString()), fuso("America/Sao_Paulo"));

  await passo("conta bancária, lançamento e conta a pagar", async () => {
    await irPara(page, "Finanças", ENDERECOS.financas);
    await botao(page, "Adicionar conta bancária").click();
    const banco = janela(page, "Adicionar conta bancária");
    await banco.getByLabel("Nome da conta bancária").fill("Banco sintético");
    await banco.getByLabel("Saldo inicial em R$").fill("1000");
    await botao(banco, "Salvar").click();
    await expect(banco).toHaveCount(0);

    await botao(page, "Novo lançamento").press("Enter");
    const lancamento = janela(page, "Novo lançamento");
    await expect(lancamento, "a janela do lançamento abre").toBeVisible();
    await lancamento.getByLabel("Descrição").fill("Mercado da semana");
    await lancamento.getByLabel("Valor em R$").fill("25,00");
    await lancamento.getByLabel("Conta bancária").selectOption({ label: "Banco sintético" });
    await botao(lancamento, "Salvar").press("Enter");
    await expect(lancamento).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Lançamentos do mês" })).toContainText(
      "Mercado da semana",
    );

    await page.locator('summary[aria-label="Outras opções de criação"]').press("Enter");
    await botao(page, "Conta a pagar").press("Enter");
    const conta = janela(page, "Adicionar conta");
    await conta.getByLabel("Nome da conta").fill("Internet de casa");
    await conta.getByLabel("Valor em R$").fill("119,90");
    await conta.getByLabel("Vencimento").fill(hoje);
    await botao(conta, "Salvar conta").press("Enter");
    await expect(conta).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Internet de casa/ }).first()).toBeVisible();
    await expect(page.locator("main")).toContainText(/975,00/);
  });

  await passo("recarregar o Painel e Finanças", async () => {
    await recarregarOPainel(page);
    await expect(bloco(page, "Finanças")).toContainText("Internet de casa");
    await expect(bloco(page, "Finanças")).toContainText(/975,00/);
    await conferir(page, "Finanças", ENDERECOS.financas, [
      page.getByRole("list", { name: "Lançamentos do mês" }).getByText("Mercado da semana"),
      page.getByRole("button", { name: /Internet de casa/ }),
    ]);
  });
});

test("cria uma pasta, envia um arquivo ao Drive e o recebe igual", async ({ page }) => {
  const passo = await entrarNoPainel(page);
  const contrato = pdf("contrato sintético");

  await passo("Drive: pasta e arquivo", async () => {
    await irPara(page, "Drive", ENDERECOS.drive);
    await botao(page, "Nova pasta").click();
    await page.getByRole("textbox", { name: "Nome" }).fill("Documentos da casa");
    await botao(page, "Criar pasta").press("Enter");
    await expect(page.getByRole("link", { name: "Documentos da casa" })).toBeVisible();
    await enviarArquivo(page, "contrato-sintetico.pdf", contrato);
    await page.locator('summary[aria-label="Ações de contrato-sintetico.pdf"]').click();
    expect(await baixar(page, botao(page, "Abrir")), "o arquivo volta igual").toEqual(contrato);
  });

  await passo("recarregar o Drive", () =>
    conferir(page, "Drive", ENDERECOS.drive, [
      page.getByRole("link", { name: "Documentos da casa" }),
      page.getByText("contrato-sintetico.pdf"),
    ]),
  );
});

test("guarda capturas, com ponteiro e com teclado, e recarrega", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("capturas, com ponteiro e com teclado", async () => {
    await irAoPainel(page);
    for (const [texto, com] of [
      ["Trocar a lâmpada da sala", "ponteiro"],
      ["Perguntar sobre o seguro", "teclado"],
    ] as const) {
      await acionar(botao(page, "Capturar"), com);
      const captura = janela(page, "Capturar");
      await expect(captura, "a janela de capturar abre").toBeVisible();
      await captura.getByLabel("O que você quer guardar?").fill(texto);
      await acionar(botao(captura, "Salvar"), com);
      await expect(captura).toBeHidden();
    }
    await expect(page.getByRole("button", { name: /^Pendentes/ })).toContainText("2");
  });

  await passo("recarregar o Painel: as duas continuam pendentes", async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: /^Pendentes/ })).toContainText("2");
  });
});

test("busca acha a tarefa, o projeto e a nota criados", async ({ page }) => {
  const passo = await entrarNoPainel(page);

  await passo("uma tarefa, um projeto e uma nota", async () => {
    await irPara(page, "Tarefas", ENDERECOS.tarefas);
    await novaTarefa(page, "Entregar o relatório");
    await irPara(page, "Projetos", ENDERECOS.projetos);
    await novoProjeto(page, "Jardim de inverno");
    await irPara(page, "Notas", ENDERECOS.notas);
    await novaNota(page, "Receita de pão");
  });

  await passo("buscar o que criou", async () => {
    await botao(page, "Buscar").click();
    const busca = janela(page, /^Buscar no /);
    const campo = busca.getByRole("combobox", { name: "Buscar no aplicativo" });
    for (const [termo, achado] of [
      ["relatório", /Entregar o relatório/],
      ["Jardim", /Jardim de inverno/],
      ["Receita", /Receita de pão/],
    ] as const) {
      await campo.fill(termo);
      // A queda mostra o que a janela respondeu: nada encontrado, ainda preparando ou falha.
      await expect(busca).toContainText(achado, { timeout: 20_000 });
      await expect(busca.getByRole("option", { name: achado })).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(busca).toHaveCount(0);
  });
});

test("cuida da conta: tema, cópia, área, senha, sair e entrar", async ({ page }) => {
  const passo = vigiar(page);
  const TITULO = "Conferir a conta";
  let pessoa = novaPessoa();

  await passo("criar a conta e a primeira tarefa", async () => {
    pessoa = await criarConta(page);
    await page.getByLabel("Título da tarefa").fill(TITULO);
    await botao(page, "Salvar no painel").click();
    await expect(page).toHaveURL(ENDERECOS.painel);
    await expect(bloco(page, "Tarefas de hoje").getByRole("listitem")).toContainText([TITULO]);
  });

  if (EM_USO) {
    await passo("confirmar o e-mail pelo código da caixa desta máquina", async () => {
      const link = page.getByRole("link", { name: "caixa de e-mail desta máquina" });
      const [caixa] = await Promise.all([page.waitForEvent("popup"), link.click()]);
      // A caixa é da máquina, e as outras partes escrevem nela ao mesmo tempo.
      const minha = caixa.locator("article", { hasText: pessoa.email });
      const codigo = minha.locator(".codigo").first();
      await expect(async () => {
        await caixa.reload();
        await expect(codigo).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const numero = await codigo.innerText();
      await caixa.close();
      await page.getByLabel("Código de confirmação").fill(numero);
      await botao(page, "Confirmar e-mail").click();
      await expect(page.getByRole("region", { name: "E-mail não confirmado" })).toHaveCount(0);
    });
  }

  await passo("guardar um arquivo no Drive", async () => {
    await irPara(page, "Drive", ENDERECOS.drive);
    await enviarArquivo(page, "recibo-sintetico.pdf", pdf("marca do recibo"));
  });

  await passo("mudar o tema", async () => {
    await irAosAjustes(page);
    const tema = page.getByRole("combobox", { name: "Tema" });
    await enviando(page, async () => void (await tema.selectOption("grafite")));
    await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  });

  await passo("baixar os dados", async () => {
    await page.goto("/ajustes/baixar-dados");
    const secao = bloco(page, "Baixar meus dados");
    const pedir = botao(secao, "Pedir uma cópia");
    await pedir.click();
    const confirmar = janela(page, "Confirme sua senha");
    await confirmar.getByLabel("Senha da conta").fill(pessoa.senha);
    await botao(confirmar, "Pedir cópia").press("Enter");
    await expect(confirmar).toBeHidden();
    await expect(async () => {
      const atualizar = botao(secao, "Atualizar situação");
      if (await atualizar.isVisible()) await atualizar.click();
      await expect(secao.getByRole("status")).toContainText("Sua cópia está pronta.", {
        timeout: 2_000,
      });
    }).toPass({ timeout: 90_000 });
    // O pacote é um .tar sem compressão: o que foi escrito e o arquivo aparecem nele.
    const copia = await baixar(page, secao.getByRole("link", { name: /^Baixar (cópia|parte 1)$/ }));
    expect(copia.includes(TITULO), "a tarefa está na cópia").toBe(true);
    expect(copia.includes("marca do recibo"), "o arquivo está na cópia").toBe(true);
  });

  await passo("desativar uma área", async () => {
    await page.goto("/ajustes/areas");
    await botao(page, "Desativar: Notas").click();
    await botao(janela(page, "Desativar Notas?"), "Desativar").click();
    await expect(botao(page, "Reativar: Notas")).toBeVisible();
    await page.goto(ENDERECOS.notas);
    await expect(page.getByText("Você desativou Notas.", { exact: false })).toBeVisible();
  });

  await passo("religar a área", async () => {
    await botao(page, "Reativar em Ajustes").click();
    await botao(page, "Reativar: Notas").click();
    await expect(botao(page, "Desativar: Notas")).toBeVisible();
    await page.goto(ENDERECOS.notas);
    await expect(botao(page, "Nova nota")).toBeEnabled();
    await expect(page.getByText("Você desativou Notas.", { exact: false })).toHaveCount(0);
  });

  const nova = `nova-${randomBytes(8).toString("hex")}`;
  await passo("trocar a senha", async () => {
    await page.goto("/ajustes/perfil");
    await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
    await page.getByLabel("Nova senha", { exact: true }).fill(nova);
    await botao(page, "Trocar a senha").click();
    await expect(page.getByText("Senha trocada.", { exact: false })).toBeVisible();
  });

  await passo("sair", async () => {
    passo.sessao.encerrada = true;
    await botao(page, "Sair").click();
    await expect(page.getByRole("banner").getByRole("link", { name: "Entrar" })).toBeVisible();
  });

  await passo("entrar de novo", async () => {
    await page.getByRole("banner").getByRole("link", { name: "Entrar" }).click();
    await page.getByLabel("E-mail", { exact: true }).fill(pessoa.email);
    await page.getByLabel("Senha", { exact: true }).fill(nova);
    passo.sessao.encerrada = false;
    await botao(page, "Entrar").press("Enter");
    await expect(bloco(page, "Tarefas de hoje").getByRole("listitem")).toContainText([TITULO]);
    await expect(page.locator("html")).toHaveAttribute("data-mc-theme", "grafite");
  });
});

async function criarContaEObterHoje(page: Page) {
  let titular = "";
  const observar = (pedido: import("@playwright/test").Request) => {
    titular ||= pedido.headers()["x-app-account"] ?? "";
  };
  page.on("request", observar);
  await criarConta(page);
  await expect.poll(() => titular).not.toBe("");
  page.off("request", observar);
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: { "x-app-account": titular },
  });
  expect(resposta.ok()).toBe(true);
  return (await resposta.json()).data.hoje as string;
}

test("conta em outro mês explica onde encontrá-la antes de ir ao Painel", async ({ page }) => {
  const hoje = await criarContaEObterHoje(page);
  const data = new Date(`${hoje.slice(0, 7)}-01T12:00:00Z`);
  data.setUTCMonth(data.getUTCMonth() + 1);
  const mes = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(data);
  await page.getByLabel("Título da tarefa").fill("Rascunho sintético");
  await page.getByRole("button", { name: "Conta", exact: true }).click();
  await page.getByLabel("Nome da conta").fill("Conta sintética futura");
  await page.getByLabel("Valor", { exact: true }).fill("10,00");
  await page.getByLabel("Vencimento").fill(data.toISOString().slice(0, 10));
  await page.getByRole("button", { name: "Salvar no painel" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `Conta salva em ${mes}. Ela aparece em Finanças nesse mês.` }),
  ).toBeVisible();
  const ir = page.getByRole("button", { name: "Ir para o Painel" });
  await expect(ir).toHaveCount(0);
  await expect(page.getByText("Salvo. Os outros textos continuam aqui.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Fazer depois" })).toBeVisible();
  await page.getByRole("button", { name: "Tarefa", exact: true }).click();
  await expect(page.getByLabel("Título da tarefa")).toHaveValue("Rascunho sintético");
  await page.getByLabel("Título da tarefa").fill("");
  await expect(ir).toBeEnabled();
  await ir.click();
  await expect(page).toHaveURL(ENDERECOS.painel);
});

test("conta do mês atual segue direto ao Painel no primeiro acesso", async ({ page }) => {
  const hoje = await criarContaEObterHoje(page);
  await page.getByRole("button", { name: "Conta", exact: true }).click();
  await page.getByLabel("Nome da conta").fill("Conta sintética do mês");
  await page.getByLabel("Valor", { exact: true }).fill("10,00");
  await page.getByLabel("Vencimento").fill(hoje);
  await page.getByRole("button", { name: "Salvar no painel" }).click();
  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(page.getByRole("button", { name: "Ir para o Painel" })).toHaveCount(0);
});
