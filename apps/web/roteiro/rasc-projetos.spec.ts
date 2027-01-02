import { diaCivil, somarDias } from "@app/base/tempo";
import type { Locator, Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Casca, expect, test } from "./casca.ts";

async function abrirProjetos(page: Page, app: Casca) {
  await app.abrir();
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
}
async function criarProjeto(page: Page, app: Casca) {
  await abrirProjetos(page, app);
  await page.getByRole("button", { name: "Novo projeto" }).click();
  const janela = page.getByRole("dialog", { name: "Novo projeto" });
  await janela.getByLabel("Nome do projeto").fill("Projeto de ensaio");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Projeto de ensaio" })).toBeVisible();
}
async function sair(
  page: Page,
  janela: Locator,
  saida: "Escape" | "Fechar" | "Cancelar" | "Voltar",
) {
  if (saida === "Escape") await page.keyboard.press("Escape");
  else if (saida === "Voltar") await page.evaluate(() => history.back());
  else await janela.getByRole("button", { name: saida, exact: true }).click();
}
async function continuarComTexto(page: Page, janela: Locator, campo: Locator, texto: string) {
  const pergunta = janela.getByRole("heading", { name: "Descartar alterações?" });
  await expect(pergunta).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pergunta).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(campo).toHaveValue(texto);
}

for (const saida of ["Escape", "Fechar", "Cancelar", "Voltar"] as const) {
  test(`novo projeto conserva o nome ao sair por ${saida}, inclusive dois Escapes`, async ({
    page,
    app,
  }) => {
    await abrirProjetos(page, app);
    await page.getByRole("button", { name: "Novo projeto" }).click();
    const janela = page.getByRole("dialog", { name: "Novo projeto" });
    const nome = janela.getByLabel("Nome do projeto");
    await nome.pressSequentially("Nome sintético");
    await sair(page, janela, saida);
    await continuarComTexto(page, janela, nome, "Nome sintético");
    await janela.getByRole("button", { name: "Cancelar" }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toHaveCount(0);
  });
}

test("sem mudança fecha; depois de salvar não pergunta", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A porta em memória não grava projetos.");
  await abrirProjetos(page, app);
  await page.getByRole("button", { name: "Novo projeto" }).click();
  let janela = page.getByRole("dialog", { name: "Novo projeto" });
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await expect(janela).toHaveCount(0);
  await page.getByRole("button", { name: "Novo projeto" }).click();
  janela = page.getByRole("dialog", { name: "Novo projeto" });
  await janela.getByLabel("Nome do projeto").fill("Salvo sem pergunta");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Salvo sem pergunta" })).toBeVisible();
});

test("renomear e nova tarefa conservam os campos até salvar", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A porta em memória não grava projetos.");
  await criarProjeto(page, app);
  await page.getByRole("button", { name: "Editar projeto", exact: true }).click();
  const nome = page.getByRole("dialog", { name: "Editar projeto" });
  await nome.getByLabel("Nome do projeto").fill("Nome alterado");
  await page.evaluate(() => history.back());
  await continuarComTexto(page, nome, nome.getByLabel("Nome do projeto"), "Nome alterado");
  await nome.getByRole("button", { name: "Salvar" }).click();
  await expect(nome).toHaveCount(0);
  await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
  const tarefa = page.getByRole("dialog", { name: "Nova tarefa" });
  await tarefa.getByLabel("Tarefa", { exact: true }).pressSequentially("Tarefa sintética");
  await tarefa.getByLabel("Prazo (opcional)").fill("2027-01-15");
  await tarefa.getByRole("button", { name: "Fechar" }).click();
  await continuarComTexto(
    page,
    tarefa,
    tarefa.getByLabel("Tarefa", { exact: true }),
    "Tarefa sintética",
  );
  await expect(tarefa.getByLabel("Prazo (opcional)")).toHaveValue("2027-01-15");
  await tarefa.getByRole("button", { name: "Salvar" }).click();
  await expect(tarefa).toHaveCount(0);
});

for (const saida of ["Escape", "Fechar", "Cancelar", "Voltar"] as const) {
  test(`a hora do aviso é preservada ao sair por ${saida}`, async ({ page, app, casca }) => {
    test.skip(casca !== "next", "A porta em memória não fornece avisoDoItem.");
    await app.abrir();
    await app.tarefaDeOntem("Tarefa com aviso");
    await page.goto(ENDERECOS.tarefas);
    await page.getByRole("button", { name: "Tarefa com aviso", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Detalhes da tarefa" })
      .getByRole("button", { name: "Aviso", exact: true })
      .click();
    const janela = page.getByRole("dialog", { name: "Aviso" });
    await janela.getByLabel("Avisar").selectOption("na_hora");
    const hora = janela.getByLabel("Hora do aviso");
    await hora.fill("13:47");
    await sair(page, janela, saida);
    await continuarComTexto(page, janela, hora, "13:47");
    await janela.getByRole("button", { name: "Cancelar" }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toHaveCount(0);
  });
}

test("perfil do Painel protege Voltar e fecha depois de salvar", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  const campo = janela.getByLabel("Nome do perfil");
  await campo.fill("Perfil sintético");
  await page.evaluate(() => history.back());
  await continuarComTexto(page, janela, campo, "Perfil sintético");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("antecedência sozinha não pede descarte no aviso", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A porta em memória não fornece avisoDoItem.");
  await app.abrir();
  await app.tarefaDeOntem("Tarefa de seleção");
  await page.goto(ENDERECOS.tarefas);
  await page.getByRole("button", { name: "Tarefa de seleção", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Detalhes da tarefa" })
    .getByRole("button", { name: "Aviso", exact: true })
    .click();
  const aviso = page.getByRole("dialog", { name: "Aviso" });
  await aviso.getByLabel("Avisar").selectOption("na_hora");
  await aviso.getByRole("button", { name: "Cancelar" }).click();
  await expect(aviso).toHaveCount(0);
});

test("nova tarefa reenviada depois de falhar o vínculo mantém a mesma operação", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A prova intercepta os comandos do serviço.");
  await criarProjeto(page, app);
  const operacoes: string[] = [];
  let falhaNaLeitura = false;
  await page.route("**/api/v1/consultas/detalheDoProjeto*", (rota) =>
    falhaNaLeitura ? rota.abort() : rota.continue(),
  );
  await page.route("**/api/v1/comandos", async (rota) => {
    const pedido = rota.request().postDataJSON() as { command: string; operation_id: string };
    if (pedido.command === "vincularTarefa") {
      operacoes.push(pedido.operation_id);
      if (operacoes.length === 1) {
        falhaNaLeitura = true;
        return rota.abort();
      }
    }
    return rota.continue();
  });
  await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("Tarefa", { exact: true }).fill("Tarefa criada uma vez");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(
    janela.getByText("A tarefa foi criada em Tarefas, mas ainda não entrou no projeto."),
  ).toBeVisible();
  falhaNaLeitura = false;
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  expect(operacoes).toHaveLength(2);
  expect(operacoes[1]).toBe(operacoes[0]);
});

async function abrirGmail(page: Page, app: Casca) {
  await app.abrir();
  const conta = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a21";
  await page.route("**/api/v1/consultas/pesquisarGmail*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          disponivel: true,
          resultados: [
            { conta, nome: "Conta sintética", falha: null, mensagens: [], envio_autorizado: true },
          ],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/rascunhosGmail*", (rota) =>
    rota.fulfill({ json: { data: [] } }),
  );
  await page.route("**/api/v1/consultas/anexosParaGmail*", (rota) =>
    rota.fulfill({ json: { data: [] } }),
  );
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await expect(page.getByRole("button", { name: "Pesquisar", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
  const janela = page.getByRole("dialog", { name: "Escrever no Gmail" });
  await expect(janela.getByLabel("Assunto")).toBeVisible();
  return janela;
}

for (const saida of ["Escape", "Fechar", "Voltar"] as const) {
  test(`Gmail preserva assunto e texto ao sair por ${saida}`, async ({ page, app, casca }) => {
    test.skip(casca !== "next", "O roteiro simula o serviço do Gmail.");
    const janela = await abrirGmail(page, app);
    const assunto = janela.getByLabel("Assunto");
    await assunto.pressSequentially("Assunto sintético");
    await janela.getByLabel("Mensagem", { exact: true }).fill("Texto sintético");
    await sair(page, janela, saida);
    await continuarComTexto(page, janela, assunto, "Assunto sintético");
    await expect(janela.getByLabel("Mensagem", { exact: true })).toHaveValue("Texto sintético");
    await janela.getByRole("button", { name: "Fechar", exact: true }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toHaveCount(0);
  });
}

test("Gmail fecha sem pergunta quando vazio ou depois de salvar", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "O roteiro simula o serviço do Gmail.");
  let janela = await abrirGmail(page, app);
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await page.getByRole("button", { name: "Escrever mensagem" }).click();
  janela = page.getByRole("dialog", { name: "Escrever no Gmail" });
  await page.route("**/api/v1/comandos", async (rota) => {
    const pedido = rota.request().postDataJSON() as {
      command: string;
      operation_id: string;
      entity_id: string;
    };
    if (pedido.command !== "criarRascunhoGmail") return rota.continue();
    return rota.fulfill({
      json: {
        receipt: {
          operation_id: pedido.operation_id,
          entity_id: pedido.entity_id,
          result: "applied",
          version: 1,
          code: null,
          message: null,
        },
      },
    });
  });
  await janela.getByLabel("Assunto").fill("Assunto salvo");
  await janela.getByLabel("Para, separados por vírgula").fill("destino@exemplo.invalid, ");
  await janela.getByRole("button", { name: "Salvar rascunho" }).click();
  await expect(janela.getByRole("button", { name: "Apagar rascunho" })).toBeVisible();
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

for (const saida of ["Escape", "Fechar", "Voltar"] as const) {
  test(`perfil conserva o nome ao sair por ${saida}`, async ({ page, app }) => {
    await app.abrir();
    await page.getByRole("button", { name: "Personalizar painel" }).click();
    const janela = page.getByRole("dialog", { name: "Personalizar painel" });
    const nome = janela.getByLabel("Nome do perfil");
    await nome.fill("Perfil sem salvar");
    await sair(page, janela, saida);
    await continuarComTexto(page, janela, nome, "Perfil sem salvar");
    await janela.getByRole("button", { name: "Fechar", exact: true }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toHaveCount(0);
  });
}

test("perfil sem mudanças fecha sem pergunta", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("aviso fecha sem pergunta depois de salvar a hora", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A porta em memória não fornece avisoDoItem.");
  await app.abrir();
  // Um aviso de ontem é recusado pelo serviço; o prazo futuro permite testar o salvamento.
  const consulta = await page.request.get("/api/v1/consultas/tarefasDeHoje", {
    headers: app.cabecalhos(),
  });
  expect(consulta.ok()).toBe(true);
  const { data } = (await consulta.json()) as { data: { hoje: string } };
  const criacao = await page.request.post("/api/v1/comandos", {
    headers: { ...app.cabecalhos(), origin: new URL(page.url()).origin },
    data: {
      contract: "sync/v1",
      command: "criarTarefa",
      operation_id: crypto.randomUUID(),
      entity_id: crypto.randomUUID(),
      observed_version: null,
      after: null,
      changes: {
        title: { next: "Tarefa com hora salva" },
        description: { next: "" },
        due_on: { next: somarDias(diaCivil(data.hoje), 2) },
      },
      created_at: new Date().toISOString(),
    },
  });
  expect((await criacao.json()).receipt.result).toBe("applied");
  await page.goto(ENDERECOS.tarefas);
  await page.getByRole("button", { name: "Tarefa com hora salva", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Detalhes da tarefa" })
    .getByRole("button", { name: "Aviso", exact: true })
    .click();
  const aviso = page.getByRole("dialog", { name: "Aviso" });
  await aviso.getByLabel("Avisar").selectOption("na_hora");
  await aviso.getByLabel("Hora do aviso").fill("13:47");
  await aviso.getByRole("button", { name: "Salvar" }).click();
  await expect(aviso).toHaveCount(0);
  await page
    .getByRole("dialog", { name: "Detalhes da tarefa" })
    .getByRole("button", { name: "Aviso", exact: true })
    .click();
  await expect(aviso.getByLabel("Avisar")).toHaveValue("na_hora");
  await expect(aviso.getByLabel("Hora do aviso")).toHaveValue("13:47");
  await aviso.getByRole("button", { name: "Cancelar" }).click();
  await expect(aviso).toHaveCount(0);
});

test("a janela só de escolha de perfil fecha sem perguntar", async ({ page, app }) => {
  await app.abrir();
  await page.getByRole("button", { name: /^Escolher perfil:/ }).click();
  const janela = page.getByRole("dialog", { name: "Perfis do painel" });
  await page.keyboard.press("Escape");
  await expect(janela).toHaveCount(0);
});

test("uma falha na releitura do Drive não desmonta a composição", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "O roteiro simula a falha da consulta do Drive.");
  const janela = await abrirGmail(page, app);
  const assunto = janela.getByLabel("Assunto");
  await assunto.fill("Texto que sobrevive à releitura");
  await page.route("**/api/v1/consultas/drive*", (rota) => rota.abort());
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(janela).toBeVisible();
  await expect(assunto).toHaveValue("Texto que sobrevive à releitura");
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
});
