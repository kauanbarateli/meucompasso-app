import { expect, type Locator, type Page, test } from "@playwright/test";
import { esperarBotoesLivresNasVariantes } from "../roteiro/botoes-livres.ts";
import { capturarVariantes } from "../roteiro/capturas.ts";
import { criarConta, entrar, fixarHoraDasConsultas } from "../roteiro/casca.ts";
import { perguntaAntesDeDescartar } from "./descartar.ts";

// Um pedido interceptado ainda no ar quando o teste acaba não pode derrubá-lo.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Uma conta nova com o ClickUp recém-ligado, com a janela da conexão aberta. */
async function abrirJanelaDoClickUp(page: Page) {
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ClickUp", exact: true }).click();
  // O simulador aceita qualquer chave sintética; o número depois de `pk_` diz de quem ela é.
  const chave = page.getByRole("dialog").getByLabel("Chave do ClickUp", { exact: true });
  await chave.fill("pk_1_SINTETICAFALSA");
  await chave.press("Enter");
  await expect(page.getByRole("button", { name: "Trocar chave" })).toBeVisible();
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  const linha = page.getByRole("button", { name: /ClickUp · Conta sintética 1/ });
  await linha.press("Enter");
  return { linha, detalhe: page.getByRole("dialog", { name: "ClickUp" }) };
}

/** O que o serviço respondeu à janela, com a hora: numa queda, diz se a busca demorou ou se perdeu. */
function anotarBusca(page: Page) {
  const respostas: string[] = [];
  page.on("response", async (resposta) => {
    const comando =
      resposta.url().endsWith("/api/v1/comandos") &&
      (resposta.request().postData() ?? "").includes("descobrirClickUp");
    if (!comando && !resposta.url().includes("/consultas/catalogoClickUp")) return;
    const quando = new Date().toISOString();
    // A página pode fechar antes de o corpo chegar.
    const corpo = await resposta.text().catch(() => "sem corpo");
    const tipo = comando ? "comando" : "consulta";
    respostas.push(`${quando} ${resposta.status()} ${tipo} ${corpo.slice(0, 600)}`);
  });
  return respostas;
}

/**
 * Conectar já escolhe os espaços e começa a carga. "Atualizar agora" só se habilita quando a
 * primeira carga acabou.
 */
async function esperarAsTarefas(page: Page, detalhe: Locator) {
  const respostas = anotarBusca(page);
  try {
    await expect(detalhe.getByRole("button", { name: "Atualizar agora" })).toBeEnabled({
      timeout: 75_000,
    });
  } catch (erro) {
    const janela = await detalhe.innerText().catch(() => "sem janela");
    throw new Error(`${erro}\n\nJanela:\n${janela}\n\nRespostas:\n${respostas.join("\n")}`);
  }
}

/** Pede os espaços e espera a busca acabar pelo que a janela diz, e não por um prazo curto. */
async function atualizarEspacos(page: Page, detalhe: Locator) {
  const respostas = anotarBusca(page);
  const espaco = detalhe.getByRole("checkbox", { name: "Espaço de exemplo" });
  const buscando = detalhe.getByText("Buscando espaços e listas…");
  try {
    // Os espaços moram no filtro opcional, que abre fechado.
    await detalhe.getByText("Filtrar por espaço ou lista").click();
    await detalhe.getByRole("button", { name: "Atualizar espaços" }).click();
    await expect(buscando.or(espaco).first()).toBeVisible();
    // Demora não derruba. Se a fila falhar, o aviso de busca some e a falha diz o que a janela mostra.
    await expect(buscando).toBeHidden({ timeout: 75_000 });
    await expect(espaco).toBeVisible();
  } catch (erro) {
    const janela = await detalhe.innerText().catch(() => "sem janela");
    throw new Error(`${erro}\n\nJanela:\n${janela}\n\nRespostas:\n${respostas.join("\n")}`);
  }
  return espaco;
}

/** Uma conta nova com o ClickUp ligado, parada no detalhe da tarefa que veio dele. */
async function abrirTarefaDoClickUp(page: Page) {
  const { linha, detalhe } = await abrirJanelaDoClickUp(page);
  await esperarAsTarefas(page, detalhe);
  const espaco = await atualizarEspacos(page, detalhe);
  // Escolher espaços é um filtro opcional: já vem tudo marcado.
  await expect(espaco).toBeChecked();
  await expect(detalhe.getByRole("checkbox", { name: "Lista de exemplo" })).toBeChecked();
  const agrupamento = detalhe.getByRole("combobox", { name: "Aberta" });
  await expect(agrupamento).toHaveValue("open");
  await agrupamento.selectOption("in_progress");
  await expect(agrupamento).toHaveValue("in_progress");
  await detalhe.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(linha).toBeFocused();
  await page.goto("/tarefas");
  await page.getByText("Tarefa de exemplo", { exact: true }).first().click();
  const tarefa = page.getByRole("dialog", { name: "Tarefa de ClickUp" });
  await expect(tarefa.getByText("ClickUp / Espaço de exemplo / Lista de exemplo")).toBeVisible();
  await expect(tarefa.getByRole("link", { name: "Abrir no ClickUp" })).toHaveAttribute(
    "href",
    "https://app.clickup.com/t/sintetica",
  );
  return tarefa;
}

test("conecta o simulador e a tarefa atribuída chega sozinha", async ({ page }) => {
  if (process.env.CAPTURAS === "1") {
    test.setTimeout(180_000);
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await fixarHoraDasConsultas(page.context());
  } else {
    test.setTimeout(120_000);
    // Cada ação tem prazo próprio: numa queda, o relatório traz a linha em que o caso parou.
    page.context().setDefaultTimeout(10_000);
    page.context().setDefaultNavigationTimeout(30_000);
  }
  // Os segundos de cada fase dizem se o caso parou em um passo ou só somou tempo demais.
  const inicio = Date.now();
  const marco = (fase: string) =>
    console.log(`[clickup] ${((Date.now() - inicio) / 1000).toFixed(1)} s: ${fase}`);
  const tarefa = await abrirTarefaDoClickUp(page);
  marco("tarefa trazida e aberta");
  if (process.env.CAPTURAS !== "1") {
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    const alteracao = page.getByRole("dialog", { name: "Alterar no ClickUp" });
    const descricao = alteracao.getByLabel("Descrição");
    await expect(descricao).toBeVisible();
    await alteracao.getByRole("button", { name: "Voltar" }).click();
    await expect(alteracao).toBeHidden();
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(descricao).toBeVisible();
    await descricao.fill("Descrição sintética por salvar");
    await perguntaAntesDeDescartar(alteracao, descricao);
    await page.evaluate(() => history.back());
    await expect(alteracao.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await alteracao.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(alteracao).toBeHidden();
    await expect(tarefa).toBeVisible();
    marco("alteração descartada");
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    const escrita = page.getByRole("dialog", { name: "Comentário e anotação" });
    await escrita.getByLabel("Sua anotação").fill("Somente minha");
    await escrita.getByRole("button", { name: "Guardar anotação" }).click();
    await expect(escrita.getByText("Anotação guardada.")).toBeVisible();
    await escrita.getByRole("button", { name: "Voltar" }).click();
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    await expect(escrita.getByLabel("Sua anotação")).toHaveValue("Somente minha");
    await escrita
      .getByLabel("Comentário", { exact: true })
      .fill("Primeira linha\n  segunda linha  ");
    await escrita
      .getByRole("checkbox", { name: "Avisar todos os participantes no ClickUp" })
      .check();
    for (const sair of [
      async () => {
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
      },
      () => page.evaluate(() => history.back()),
      () => escrita.getByRole("button", { name: "Voltar", exact: true }).click(),
    ]) {
      await sair();
      await expect(escrita.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
      await escrita.getByRole("button", { name: "Continuar editando" }).click();
      await expect(escrita.getByLabel("Comentário", { exact: true })).toHaveValue(
        "Primeira linha\n  segunda linha  ",
      );
      await expect(tarefa).toBeAttached();
    }
    marco("anotação guardada e comentário escrito");
    await escrita.getByRole("button", { name: "Revisar" }).click();
    const confirmacao = page.getByRole("dialog", { name: "Comentário no ClickUp" });
    await expect(confirmacao.getByText("Primeira linha", { exact: false })).toBeVisible();
    await expect(confirmacao.getByText("Não é possível desfazer esta ação.")).toBeVisible();
    let confirmacoes = 0;
    page.on("request", (pedido) => {
      if (
        pedido.url().includes("/api/v1/comandos") &&
        pedido.postDataJSON()?.command === "confirmarOperacao"
      )
        confirmacoes++;
    });
    await confirmacao.getByRole("button", { name: "Publicar comentário" }).dblclick();
    await expect.poll(() => confirmacoes).toBe(1);

    // O desfecho fica à vista, e o botão abre a janela de novo depois de fechada.
    await expect(confirmacao.getByText("A alteração foi feita no ClickUp.")).toBeVisible({
      timeout: 20_000,
    });
    await confirmacao.getByRole("button", { name: "Fechar" }).last().click();
    await expect(confirmacao).toBeHidden();
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    await expect(escrita.getByLabel("Comentário", { exact: true })).toHaveValue("");

    marco("comentário publicado");
    // Depois de uma falha no envio, o texto editado segue como envio novo.
    await page.route("**/api/v1/comandos", (rota) =>
      rota.request().postDataJSON()?.command === "proporComentarioClickUp"
        ? rota.abort("connectionfailed")
        : rota.fallback(),
    );
    await escrita.getByLabel("Comentário", { exact: true }).fill("Primeira tentativa");
    await escrita.getByRole("button", { name: "Revisar" }).click();
    await expect(escrita.getByRole("alert")).toContainText("seu texto continua aqui");
    await page.unroute("**/api/v1/comandos");
    await escrita.getByLabel("Comentário", { exact: true }).fill("Segunda tentativa");
    await escrita.getByRole("button", { name: "Revisar" }).click();
    await expect(confirmacao.getByText("Segunda tentativa")).toBeVisible();

    // Cancelar volta ao formulário com o texto, e sair dele pergunta antes.
    await confirmacao.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(escrita.getByText("Cancelado. Nada foi enviado ao ClickUp.")).toBeVisible();
    await expect(escrita.getByLabel("Comentário", { exact: true })).toHaveValue(
      "Segunda tentativa",
    );
    await escrita.getByRole("button", { name: "Voltar", exact: true }).click();
    await expect(escrita.getByText("Descartar alterações?")).toBeVisible();
    await escrita.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(escrita).toBeHidden();
    await expect(tarefa.getByRole("button", { name: "Comentário e anotação" })).toBeFocused();

    marco("envio que falhou e cancelamento");
    // A anotação mudada em outro lugar mostra as duas versões, e nada se perde até a escolha.
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    await expect(escrita.getByLabel("Sua anotação")).toHaveValue("Somente minha");
    const outraAba = await page.context().newPage();
    await outraAba.goto("/tarefas");
    await outraAba.getByText("Tarefa de exemplo", { exact: true }).first().click();
    await outraAba
      .getByRole("dialog", { name: "Tarefa de ClickUp" })
      .getByRole("button", { name: "Comentário e anotação" })
      .click();
    const deFora = outraAba.getByRole("dialog", { name: "Comentário e anotação" });
    await expect(deFora.getByLabel("Sua anotação")).toHaveValue("Somente minha");
    await deFora.getByLabel("Sua anotação").fill("Escrita em outra aba");
    await deFora.getByRole("button", { name: "Guardar anotação" }).click();
    await expect(deFora.getByText("Anotação guardada.")).toBeVisible();
    await outraAba.close();
    await esperarBotoesLivresNasVariantes(page, escrita);
    await escrita.getByLabel("Sua anotação").fill("Escrita nesta aba");
    await escrita.getByRole("button", { name: "Guardar anotação" }).click();
    await expect(escrita.getByRole("region", { name: "A que está guardada" })).toContainText(
      "Escrita em outra aba",
    );
    await expect(escrita.getByRole("region", { name: "A sua" })).toContainText("Escrita nesta aba");
    await expect(escrita.getByText("Anotação guardada.")).toHaveCount(0);
    await esperarBotoesLivresNasVariantes(page, escrita);
    await escrita.getByRole("button", { name: "Guardar a minha" }).click();
    await expect(escrita.getByText("Anotação guardada.")).toBeVisible();
    await escrita.getByRole("button", { name: "Voltar", exact: true }).click();
    await expect(escrita).toBeHidden();

    marco("duas versões da anotação");
    // A leitura que falha oferece tentar de novo.
    await page.route("**/api/v1/consultas/pessoasComentarioClickUp**", (rota) =>
      rota.abort("connectionfailed"),
    );
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    const deNovo = escrita.getByRole("button", { name: "Tentar de novo" });
    await expect(deNovo).toBeVisible({ timeout: 20_000 });
    await page.unroute("**/api/v1/consultas/pessoasComentarioClickUp**");
    await deNovo.click();
    await expect(deNovo).toBeHidden();
    await expect(escrita.getByText(/Sai pela conta/)).toBeVisible();

    // A pendência vira aviso com botão, e a anotação continua ao alcance.
    await escrita.getByLabel("Comentário", { exact: true }).fill("Fica pendente");
    await escrita.getByRole("button", { name: "Revisar" }).click();
    await expect(confirmacao.getByText("Fica pendente")).toBeVisible();
    await confirmacao.getByRole("button", { name: "Fechar" }).click();
    await expect(confirmacao).toBeHidden();
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    await expect(escrita.getByText(/Há um comentário pendente nesta tarefa\./)).toBeVisible();
    await expect(escrita.getByRole("button", { name: "Revisar" })).toBeDisabled();
    await expect(escrita.getByLabel("Sua anotação")).toHaveValue("Escrita nesta aba");

    marco("leitura que falhou e pendência");
    // Pessoas que mudaram pedem olhar de novo antes de o botão publicar. A mudança é a única
    // parte sintética: a operação é a que o serviço guardou.
    await page.route("**/api/v1/consultas/detalheDaOperacao**", async (rota) => {
      const resposta = await rota.fetch();
      const corpo = await resposta.json();
      corpo.data.reason = "version_changed";
      for (const mudanca of corpo.data.content?.changes ?? [])
        if (mudanca.field === "avisados") {
          mudanca.previous = mudanca.after;
          mudanca.after = JSON.stringify({ responsaveis: ["Pessoa nova"], acompanhantes: [] });
        }
      await rota.fulfill({ response: resposta, json: corpo });
    });
    await escrita.getByRole("button", { name: "Ver o comentário pendente" }).click();
    await expect(confirmacao.getByText(/Responsáveis: Pessoa nova\./)).toBeVisible();
    await expect(confirmacao.getByRole("button", { name: "Publicar comentário" })).toHaveCount(0);
    await confirmacao.getByRole("button", { name: "Conferir de novo" }).click();
    // A releitura é do serviço, fora do pedido: o botão volta quando ela termina.
    await expect(confirmacao.getByRole("button", { name: "Publicar comentário" })).toBeVisible({
      timeout: 20_000,
    });
    await confirmacao.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(escrita.getByText("Cancelado. Nada foi enviado ao ClickUp.")).toBeVisible();
    await expect(escrita.getByLabel("Comentário", { exact: true })).toHaveValue("Fica pendente");
    await page.unroute("**/api/v1/consultas/detalheDaOperacao**");
    await escrita.getByRole("button", { name: "Voltar", exact: true }).click();
    await escrita.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(escrita).toBeHidden();

    marco("pessoas que mudaram");
    // A escolha única aparece pelo rótulo, na janela e na confirmação.
    await tarefa.getByRole("button", { name: "Voltar", exact: true }).click();
    await page.route("**/api/v1/consultas/configuracaoCriacaoClickUp**", (rota) =>
      rota.fulfill({
        json: {
          data: {
            conta: "Conta sintética",
            destino: "Espaço de exemplo / Lista de exemplo",
            campos: [
              {
                id: "campo-prioridade",
                nome: "Prioridade",
                tipo: "drop_down",
                obrigatorio: true,
                opcoes: [{ id: "opcao-alta", nome: "Alta", ordem: 0 }],
              },
            ],
            membros: [],
            acompanhantes: null,
            responsaveisDaLista: null,
          },
        },
      }),
    );
    await page.getByRole("button", { name: "Criar no ClickUp" }).click();
    const nova = page.getByRole("dialog", { name: "Criar no ClickUp" });
    await nova.getByRole("button", { name: "Voltar" }).click();
    await expect(nova).toBeHidden();
    await page.getByRole("button", { name: "Criar no ClickUp" }).click();
    await nova.getByRole("combobox", { name: "Conta, espaço e lista" }).selectOption({ index: 1 });
    await nova.getByLabel("Título").fill("Tarefa sintética nova");
    await perguntaAntesDeDescartar(nova, nova.getByLabel("Título"));
    await nova
      .getByRole("combobox", { name: "Prioridade (obrigatório)" })
      .selectOption("opcao-alta");
    await nova.getByRole("button", { name: "Revisar" }).click();
    const criacao = page.getByRole("dialog", { name: "Criar tarefa no ClickUp" });
    await expect(criacao.getByText("Prioridade: Alta")).toBeVisible();
    await expect(criacao.getByText(/opcao-alta/)).toHaveCount(0);
    await criacao.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(nova.getByLabel("Título")).toHaveValue("Tarefa sintética nova");
    marco("criação revista, fim");
  }
  if (process.env.CAPTURAS === "1" && test.info().project.name === "claro") {
    const dados = {
      ticket: "MC13-01",
      titulo: "Alterar no ClickUp",
      tela: "alterar-clickup",
    } as const;
    let liberar = () => {};
    let espera: Promise<void> | undefined = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    let modo: "permissao" | "formulario" | "limite" | "falha" | "conflito" = "permissao";
    let leituras = 0;
    await page.route("**/api/v1/consultas/alteracaoClickUp**", async (rota) => {
      await espera;
      if (modo === "falha") return rota.abort("connectionfailed");
      const id = new URL(rota.request().url()).searchParams.get("tarefa");
      leituras++;
      await rota.fulfill({
        json: {
          data: {
            id,
            version: 1,
            titulo: "Tarefa sintética",
            situacao: "Aberta",
            situacoes: [
              { nome: "Aberta", tipo: "open", grupo: "open" },
              { nome: "Em andamento", tipo: "custom", grupo: "in_progress" },
            ],
            prazo: null,
            descricao: "Descrição sintética",
            conferidaEm: leituras > 1 ? "2026-03-18T15:00:00.000Z" : null,
            lida: true,
            falha: modo === "limite" ? "limite" : null,
            podeAlterar: modo !== "permissao",
            fuso: "America/Sao_Paulo",
            operacao:
              modo === "conflito"
                ? { id: "00000000-0000-4000-8000-000000000099", situacao: "proposed" }
                : null,
          },
        },
      });
    });
    await page.route("**/api/v1/consultas/detalheDaOperacao**", (rota) =>
      rota.fulfill({
        json: {
          data: {
            id: "00000000-0000-4000-8000-000000000099",
            version: 1,
            status: "proposed",
            reason: "version_changed",
            seal: "sintetico",
            expired: false,
            checking: false,
            can_repropose: false,
            repropose_from: null,
            content: {
              title: "Tarefa sintética",
              action: "Salvar no ClickUp",
              account: "Conta sintética",
              destination: "ClickUp",
              consequence: "Alterar a tarefa sintética.",
              changes: [
                {
                  field: "situacao",
                  before: "Em andamento",
                  after: "Concluída",
                  previous: "Aberta",
                },
              ],
            },
          },
        },
      }),
    );
    await page.route("**/api/v1/comandos", (rota) =>
      rota.fulfill({ json: { receipt: { result: "applied" } } }),
    );
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    const janela = page.getByRole("dialog", { name: "Alterar no ClickUp" });
    await expect(janela.getByText("Conferindo no ClickUp…")).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "conferindo" }, [1440, 768, 320]);
    liberar();
    espera = undefined;
    await expect(janela.getByText(/não permite alterar tarefas/)).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "formulario";
    leituras = 0;
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(janela.getByLabel("Situação no ClickUp")).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "escolher-alteracao" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "limite";
    leituras = 0;
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(
      janela.getByText("O ClickUp pediu para esperar. Tente de novo daqui a pouco."),
    ).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "espera-do-provedor" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "falha";
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(
      janela.getByText("Não foi possível falar com o serviço. Tente de novo."),
    ).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "falha" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "conflito";
    leituras = 0;
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(page.getByText("Na proposta anterior")).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "conflito" }, [1440, 768, 320]);
  }
});

test("confirmar e fechar a alteração não leva o detalhe no descarte seguinte", async ({ page }) => {
  test.skip(process.env.CAPTURAS === "1", "Não há o que capturar.");
  test.setTimeout(120_000);
  const tarefa = await abrirTarefaDoClickUp(page);
  const abrir = tarefa.getByRole("button", { name: "Alterar no ClickUp" });
  const alteracao = page.getByRole("dialog", { name: "Alterar no ClickUp" });
  const descricao = alteracao.getByLabel("Descrição");

  await abrir.click();
  await descricao.fill("Descrição sintética confirmada");
  await alteracao.getByRole("button", { name: "Revisar mudança" }).click();
  const confirmacao = page.getByRole("dialog", { name: "Tarefa do ClickUp" });
  await confirmacao.getByRole("button", { name: "Salvar no ClickUp" }).click();
  await expect(confirmacao.getByText("A alteração foi feita no ClickUp.")).toBeVisible({
    timeout: 20_000,
  });
  await confirmacao.getByRole("button", { name: "Fechar" }).last().click();
  await expect(alteracao).toBeHidden();

  await abrir.click();
  await descricao.fill("Descrição sintética por descartar");
  await alteracao.getByRole("button", { name: "Voltar", exact: true }).click();
  await alteracao.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(alteracao).toBeHidden();
  await expect(abrir).toBeFocused();
});

test("a cópia trocada com a janela aberta pede outra revisão sem perder a escolha", async ({
  page,
}) => {
  test.skip(process.env.CAPTURAS === "1", "Não há o que capturar.");
  test.setTimeout(120_000);
  const tarefa = await abrirTarefaDoClickUp(page);
  await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
  const alteracao = page.getByRole("dialog", { name: "Alterar no ClickUp" });
  const descricao = alteracao.getByLabel("Descrição");
  await descricao.fill("Descrição sintética que fica");
  // O serviço recusa uma vez, como faz quando a carga periódica passa depois da conferência.
  let recusadas = 0;
  let conferidas = 0;
  await page.route("**/api/v1/comandos", (rota) => {
    const corpo = rota.request().postData() ?? "";
    if (corpo.includes("conferirTarefaClickUp")) conferidas++;
    if (recusadas > 0 || !corpo.includes("proporAlteracaoClickUp")) return rota.continue();
    recusadas++;
    return rota.fulfill({
      json: {
        receipt: {
          result: "rejected",
          code: "conferir_antes",
          message: "Confira a tarefa no ClickUp antes de propor a mudança.",
        },
      },
    });
  });
  const revisar = alteracao.getByRole("button", { name: "Revisar mudança" });
  await revisar.click();
  await expect(alteracao.getByRole("alert")).toHaveText(
    "A tarefa acabou de ser atualizada. Confira e revise a mudança de novo.",
  );
  await expect(revisar).toBeVisible({ timeout: 20_000 });
  expect([recusadas, conferidas]).toEqual([1, 1]);
  await expect(descricao).toHaveValue("Descrição sintética que fica");
  await revisar.click();
  await expect(
    page
      .getByRole("dialog", { name: "Tarefa do ClickUp" })
      .getByRole("button", { name: "Salvar no ClickUp" }),
  ).toBeVisible({ timeout: 20_000 });
});

test("depois de concluir, a janela diz o desfecho e de que tarefa", async ({ page }) => {
  test.skip(process.env.CAPTURAS === "1", "Não há o que capturar.");
  test.setTimeout(120_000);
  const tarefa = await abrirTarefaDoClickUp(page);
  await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
  const alteracao = page.getByRole("dialog", { name: "Alterar no ClickUp" });
  await alteracao.getByLabel("Situação no ClickUp").selectOption("complete");
  // Quem entrou por outra aba só tem nome na leitura feita depois de propor.
  const releitura = page.waitForRequest((pedido) =>
    pedido.url().includes("/consultas/alteracaoClickUp"),
  );
  await alteracao.getByRole("button", { name: "Revisar mudança" }).click();
  await releitura;
  const confirmacao = page.getByRole("dialog", { name: "Tarefa do ClickUp" });
  await confirmacao.getByRole("button", { name: "Concluir nos dois" }).click();
  await expect(confirmacao.getByText("A alteração foi feita no ClickUp.")).toBeVisible({
    timeout: 20_000,
  });
  // O serviço apaga o conteúdo no fim: a janela continua dizendo o que foi mudado.
  await expect(confirmacao.getByRole("heading", { name: "Tarefa de exemplo" })).toBeVisible();
  await expect(confirmacao.getByText("Depois", { exact: false }).first()).toBeVisible();
});

test("a leitura que chega atrasada não apaga os espaços da tela", async ({ page }) => {
  test.skip(process.env.CAPTURAS === "1", "Não há o que capturar.");
  test.setTimeout(120_000);
  let soltar = () => {};
  const solta = new Promise<void>((pronta) => {
    soltar = pronta;
  });
  let pedidas = 0;
  let entregue: Promise<void> | undefined;
  // A janela lê duas vezes ao abrir no servidor de desenvolvimento: a primeira resposta, ainda sem
  // espaços, fica guardada e só chega depois de os espaços aparecerem.
  await page.route("**/api/v1/consultas/catalogoClickUp*", (rota) => {
    if (++pedidas !== 1) return rota.continue();
    entregue = (async () => {
      const resposta = await rota.fetch();
      await solta;
      await rota.fulfill({ response: resposta });
    })();
    return entregue;
  });
  const { detalhe } = await abrirJanelaDoClickUp(page);
  const espaco = await atualizarEspacos(page, detalhe);

  soltar();
  await entregue;
  // Não há o que esperar aparecer: o que se prova é que nada some depois de ela chegar.
  await page.waitForTimeout(500);
  await expect(espaco).toBeVisible();
});
